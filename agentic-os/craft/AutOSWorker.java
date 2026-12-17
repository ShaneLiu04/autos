import com.fasterxml.jackson.databind.ObjectMapper;
import io.autos.runtime.craft.*;
import io.autos.runtime.entity.CraftTask;
import io.autos.runtime.entity.SemanticMemory;
import io.autos.runtime.harness.HarnessEngine;
import io.autos.runtime.loop.api.*;
import io.autos.runtime.loop.engine.LoopEngine;
import io.autos.runtime.memory.*;
import io.autos.runtime.metrics.MetricsService;
import io.autos.runtime.swarm.*;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;

/** One local job per JVM. Java runtime owns execute, pause, resume and OTAC completion. */
public final class AutOSWorker {
    record Item(String name, long amount) {}
    record Decision(String craftId, String decision, long cap, List<Item> items) {}
    private final Path dir;
    private final ObjectMapper json = new ObjectMapper();
    private final CountDownLatch paused = new CountDownLatch(1);
    private final CountDownLatch finished = new CountDownLatch(1);
    private volatile List<String> steps;
    private volatile Decision input;
    private volatile boolean verified;

    private AutOSWorker(Path dir) { this.dir = dir; }

    private void publish(String event, Object data) {
        try {
            Path tmp = Files.createTempFile(dir, "event-", ".tmp");
            json.writeValue(tmp.toFile(), data);
            Files.move(tmp, dir.resolve(event + ".json"), StandardCopyOption.ATOMIC_MOVE);
        } catch (Exception e) {
            throw new IllegalStateException("Cannot publish " + event, e);
        }
    }

    private final class Recorder extends CraftRecorder {
        Recorder() { super(null); }
        @Override public void start(String id, String user, String goal, String mode, List<Long> kb) {
            if (!"COLLABORATIVE".equals(mode)) throw new IllegalStateException(mode);
            publish("start", Map.of("craftId",id,"mode",mode));
        }
        @Override public void status(String id, String state) {
            if ("PAUSED".equals(state)) {
                publish("plan", Map.of("craftId",id,"status",state,"steps",steps));
                paused.countDown();
            } else if ("RUNNING".equals(state)) {
                publish("running", Map.of("craftId",id,"status",state));
            }
        }
        @Override public void finish(String id, String state, String output, String type,
                                     List<String> trace, long elapsed) {
            publish("result", Map.of("craftId",id,"status",state,"output",output,
                    "trace",List.copyOf(trace),"elapsed",elapsed));
            finished.countDown();
            paused.countDown();
        }
    }

    // Task-local memory only. No Redis, user profile writes, model or remote tools.
    private static final class LocalBus extends SharedMemoryBus {
        private final Map<String,Object> values = new ConcurrentHashMap<>();
        LocalBus() { super(null); }
        @Override public void initCraft(String id) { values.clear(); }
        @Override public void clearCraft(String id) { values.clear(); }
        @Override public void write(String id,String key,Object v) { values.put(key,v); }
        @Override public void write(String id,String key,Object v,MemoryScope scope) { write(id,key,v); }
        @Override public Object read(String id,String key) { return values.get(key); }
    }

    private final class BudgetExecutor extends SwarmOrchestrator {
        BudgetExecutor(LocalBus bus, MetricsService metrics, HarnessEngine harness, AutoPlanner planner) {
            super(bus,null,null,metrics,harness,null,null,planner,null,null);
        }
        @Override public CraftEngine.CraftResult execute(CraftTask plan, String id,
                SharedMemoryBus bus, LoopContext loop) {
            if (!id.equals(input.craftId())) throw new IllegalStateException("Craft ID mismatch");
            List<Item> items = new ArrayList<>();
            long total = 0, delta = 0;
            String chart = "", insight = "";
            var result = new CraftEngine.CraftResult();
            for (var layer : DagScheduler.scheduleLayers(plan.getSteps())) {
                for (var step : layer) {
                    switch (step.getName()) {
                        case "数据获取" -> items.addAll(input.items());
                        case "数据清洗" -> {
                            if (items.isEmpty() || items.size() > 100 || input.cap() < 0 ||
                                items.stream().anyMatch(i -> i.amount()<0 || i.amount()>99999999 || i.name().isBlank()) ||
                                items.stream().map(Item::name).distinct().count() != items.size())
                                throw new IllegalArgumentException("无效预算");
                            items.sort(Comparator.comparingLong(Item::amount).reversed());
                        }
                        case "探索性分析" -> total = items.stream().mapToLong(Item::amount).sum();
                        case "建模分析" -> delta = total - input.cap();
                        case "可视化" -> {
                            StringBuilder bars = new StringBuilder();
                            for (Item i : items) {
                                long pct = total == 0 ? 0 : Math.round(100.0*i.amount()/total);
                                bars.append("%s  %d 元  %s %d%%\n".formatted(i.name(),i.amount(),
                                        "▰".repeat((int)Math.round(pct/10.0)),pct));
                            }
                            chart = bars.toString();
                        }
                        case "洞察提炼" -> insight = "最大支出：" + items.get(0).name() + " " + items.get(0).amount() + " 元";
                        case "报告撰写" -> result.setOutput(("预算合计 %d 元 · 上限 %d 元 · %s %d 元\n%s\n\n%s")
                                .formatted(total,input.cap(),delta>0?"超出":"剩余",Math.abs(delta),insight,chart));
                        default -> throw new IllegalStateException("未授权的计划步骤");
                    }
                    step.setStatus(CraftTask.Step.Status.COMPLETED);
                }
            }
            verified = result.getOutput()!=null && total == input.items().stream().mapToLong(Item::amount).sum();
            return result;
        }
    }

    private void run() throws Exception {
        var metrics = new MetricsService(new SimpleMeterRegistry());
        var bus = new LocalBus();
        var memory = new MemoryRecallService(bus,null,null) {
            @Override public SemanticMemory storeSemanticFact(Long u,String id,String k,String v,String s,double c) {
                bus.write(id,k,v);
                return new SemanticMemory();
            }
            @Override public void saveEpisode(Long u,String id,String type,String goal,String trace,
                    String output,boolean ok,Double rating) { bus.write(id,"episode",trace); }
        };
        var planner = new AutoPlanner(null) {
            @Override public CraftTask plan(String goal,Map<String,Object> budget) {
                var task = super.plan(goal,budget);
                steps = DagScheduler.scheduleLayers(task.getSteps()).stream().flatMap(List::stream)
                        .map(CraftTask.Step::getName).toList();
                return task;
            }
        };
        var harness = new HarnessEngine(List.of(),metrics);
        Loop check = new Loop() {
            public String name() { return "autos-budget"; }
            public LoopOutcome evaluate(LoopContext ctx) {
                return verified ? LoopOutcome.complete("核验合计通过") : LoopOutcome.abort("预算核验失败");
            }
        };
        var engine = new CraftEngine(planner,new BudgetExecutor(bus,metrics,harness,planner),
                bus,null,null,metrics,harness,new LoopEngine(List.of(check),metrics,bus),
                memory,null,new Recorder());
        String id = engine.execute("1","先给我看看预算数据分析计划",List.of(),null);
        if (!paused.await(30,TimeUnit.SECONDS)) throw new TimeoutException("planning");
        if (finished.getCount()==0) return;
        Path file = dir.resolve("decision.json");
        long deadline = System.nanoTime()+TimeUnit.MINUTES.toNanos(30);
        while (!Files.exists(file) && System.nanoTime()<deadline) TimeUnit.MILLISECONDS.sleep(160);
        if (Files.exists(file)) input = json.readValue(file.toFile(),Decision.class);
        if (input==null || !id.equals(input.craftId()) || !"approve".equals(input.decision())) {
            // Java runtime treats non-approval text as a replan. Never pass a refusal to resume().
            publish("result",Map.of("craftId",id,"status","ABORTED"));
            return;
        }
        engine.resume(id,"确认");
        if (!finished.await(30,TimeUnit.SECONDS)) throw new TimeoutException("execution");
    }

    public static void main(String[] args) {
        try {
            new AutOSWorker(Path.of(args[0])).run();
            System.exit(0); // CraftEngine owns a non-daemon pool; JVM scope is one job.
        } catch (Exception e) {
            e.printStackTrace();
            System.exit(1);
        }
    }
}
