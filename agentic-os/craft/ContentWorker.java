import com.fasterxml.jackson.databind.ObjectMapper;
import io.autos.runtime.config.AiConfigHolder;
import io.autos.runtime.service.knowledge.DocumentExtractor;
import io.autos.runtime.service.knowledge.StructuredDocumentParser;
import io.autos.runtime.service.rag.RRFFusion;
import io.autos.runtime.service.rag.RetrievedChunk;
import org.apache.poi.ss.usermodel.DataFormatter;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.stream.Collectors;

/** Local JSON lines over stdio. Only document bytes and extension cross the boundary. */
public final class ContentWorker {
    record Doc(String id, String text) {}
    record Request(String query, List<Doc> docs, String extension, byte[] bytes) {}
    record Hit(RetrievedChunk chunk, int score) {}

    // No Spring context or model. RRFFusion reads only the default k from the empty config.
    private final RRFFusion fusion = new RRFFusion(new AiConfigHolder(null,null,null,null,null,null));

    private static List<RetrievedChunk> matches(List<RetrievedChunk> docs, Set<String> terms) {
        List<Hit> hits = new ArrayList<>();
        for (var chunk : docs) {
            String text = chunk.getContent().toLowerCase(Locale.ROOT);
            int score = 0;
            for (String term : terms) if (text.contains(term)) score++;
            if (score > 0) hits.add(new Hit(chunk, score));
        }
        return hits.stream().sorted(Comparator.comparingInt(Hit::score).reversed())
            .map(Hit::chunk).toList();
    }

    private List<String> rank(Request request) {
        Set<String> words = new HashSet<>(), pairs = new HashSet<>();
        for (String token : request.query.toLowerCase(Locale.ROOT).split("[^\\p{L}\\p{N}]+")) {
            if (token.isEmpty()) continue;
            words.add(token);
            int[] points = token.codePoints().toArray();
            for (int i = 1; i < points.length; i++) pairs.add(new String(points, i-1, 2));
        }
        List<RetrievedChunk> chunks = new ArrayList<>();
        for (Doc doc : request.docs) {
            var chunk = new RetrievedChunk();
            chunk.setId(doc.id);
            chunk.setContent(doc.text);
            // Separate source namespaces preserve distinct evidence with identical text.
            chunk.setKnowledgeBaseId((long)chunks.size());
            chunks.add(chunk);
        }
        var fused = fusion.fuse(matches(chunks, words), matches(chunks, pairs), chunks.size());
        Set<String> ids = new LinkedHashSet<>();
        fused.forEach(c -> ids.add(c.getId()));
        chunks.forEach(c -> ids.add(c.getId()));
        return List.copyOf(ids);
    }

    private String parse(Request request) throws IOException {
        var input = new ByteArrayInputStream(request.bytes);
        if ("xlsx".equals(request.extension)) {
            var text = new StringBuilder();
            var format = new DataFormatter(Locale.ROOT);
            format.setUseCachedValuesForFormulaCells(true);
            try (var book = new XSSFWorkbook(input)) {
                for (var sheet : book) {
                    text.append(sheet.getSheetName()).append('\n');
                    for (var row : sheet) {
                        int column = 0;
                        for (var cell : row) {
                            text.append("\t".repeat(cell.getColumnIndex() - column));
                            text.append(format.formatCellValue(cell));
                            column = cell.getColumnIndex();
                        }
                        text.append('\n');
                    }
                }
            }
            return text.toString();
        }
        String text = new DocumentExtractor().extract(input, request.extension);
        return new StructuredDocumentParser().parse(text).stream()
            .map(StructuredDocumentParser.DocumentBlock::content).collect(Collectors.joining("\n\n"));
    }

    public static void main(String[] args) throws IOException {
        var output = new PrintStream(System.out, true, StandardCharsets.UTF_8);
        System.setOut(System.err); // Keep dependency logging off the response stream.
        var json = new ObjectMapper();
        var worker = new ContentWorker();
        var reader = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
        for (String line; (line = reader.readLine()) != null;) {
            try {
                var request = json.readValue(line, Request.class);
                Object result = request.docs == null ? worker.parse(request) : worker.rank(request);
                if (result instanceof String text && text.length() > 2_000_000) throw new IOException();
                output.println(json.writeValueAsString(result));
            } catch (Exception e) {
                output.println("null");
            }
        }
    }
}
