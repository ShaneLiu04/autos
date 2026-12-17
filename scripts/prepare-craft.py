"""Compile AutOS adapters against a trusted local Java runtime without modifying it."""
import argparse
import os
from pathlib import Path
import subprocess
from xml.etree import ElementTree

app = Path(__file__).resolve().parents[1] / "agentic-os"
out = app / "build" / "craft"
parser = argparse.ArgumentParser()
parser.add_argument("runtime", type=Path)
parser.add_argument("--classpath", type=Path, help="Maven dependency:build-classpath output")
args = parser.parse_args()
target = args.runtime.resolve() / "backend" / "target"
classes = target / "classes"
engines = list(classes.glob("**/craft/CraftEngine.class"))
if len(engines) != 1:
    parser.error("Expected one compiled craft/CraftEngine.class under backend/target/classes")
parts = engines[0].relative_to(classes).parts[:-2]
if not parts or not all(part.isidentifier() for part in parts):
    parser.error("Invalid Java package")
namespace = ".".join(parts)
if args.classpath:
    cp = args.classpath.read_text(encoding="utf-8").strip()
else:
    # Reuse the resolved dependency versions even with an offline Maven mirror.
    report = target / f"surefire-reports/TEST-{namespace}.craft.CraftEngineHelpersTest.xml"
    if not report.exists():
        parser.error("Provide --classpath or run CraftEngineHelpersTest in the backend")
    cp = ElementTree.parse(report).find(".//property[@name='java.class.path']").attrib["value"]
jars = [Path(item) for item in cp.split(os.pathsep) if item.endswith(".jar")]
if not jars or any(not jar.is_absolute() or not jar.is_file() for jar in jars):
    parser.error("Missing Maven dependencies; regenerate --classpath locally")
out.mkdir(parents=True, exist_ok=True)
classpath = os.pathsep.join(p.as_posix() for p in [out, classes, *jars])
flags = out / "compile.args"
flags.write_text(f'-classpath "{classpath}"\n', encoding="utf-8")
generated = out / "generated"
generated.mkdir(exist_ok=True)
sources = []
for name in ("AutOSWorker.java", "ContentWorker.java"):
    text = (app / "craft" / name).read_text(encoding="utf-8")
    source = generated / name
    source.write_text(text.replace("io.autos.runtime.", namespace + "."), encoding="utf-8")
    sources.append(source)
subprocess.run(["javac", "-J-Dfile.encoding=UTF-8", "-encoding", "UTF-8", "-proc:none",
                "--release", "17", "-d", out, f"@{flags}", *sources], check=True)
(out / "java.args").write_text(
    f'-Dfile.encoding=UTF-8 -Xmx128m -classpath "{classpath}"\n', encoding="utf-8")
print("Compiled AutOSWorker and ContentWorker against", classes, "with", len(jars), "dependency jars")
