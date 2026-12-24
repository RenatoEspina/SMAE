package Aha;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.function.Predicate;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Guía del tutor con fragmentos condicionales de AHA:
 * {@code <!-- if EXPR -->…<!-- else -->…<!-- endif -->}, anidables.
 * Se analiza al cargar el dominio (los marcadores desbalanceados son error de carga)
 * y se resuelve contra el modelo de usuario antes de que la guía llegue al LLM.
 */
public final class PlantillaGuia {

    private static final Pattern MARCADOR = Pattern.compile("<!--\\s*(if\\b(.*?)|else|endif)\\s*-->", Pattern.DOTALL);

    private sealed interface Nodo permits Texto, Condicional {
    }

    private record Texto(String contenido) implements Nodo {
    }

    private record Condicional(Expresion condicion, List<Nodo> entonces, List<Nodo> sino) implements Nodo {
    }

    /** Fragmento abierto mientras se analiza. */
    private static final class Marco {
        final Expresion condicion;
        final String textoCondicion;
        final List<Nodo> entonces = new ArrayList<>();
        final List<Nodo> sino = new ArrayList<>();
        boolean enElse = false;

        Marco(Expresion condicion, String textoCondicion) {
            this.condicion = condicion;
            this.textoCondicion = textoCondicion;
        }

        List<Nodo> actual() {
            return enElse ? sino : entonces;
        }
    }

    private final List<Nodo> raiz;

    private PlantillaGuia(List<Nodo> raiz) {
        this.raiz = raiz;
    }

    public static PlantillaGuia analizar(String guia) {
        String texto = guia == null ? "" : guia;
        List<Nodo> raiz = new ArrayList<>();
        Deque<Marco> pila = new ArrayDeque<>();
        Matcher m = MARCADOR.matcher(texto);
        int desde = 0;
        while (m.find()) {
            List<Nodo> destino = pila.isEmpty() ? raiz : pila.peek().actual();
            if (m.start() > desde) {
                destino.add(new Texto(texto.substring(desde, m.start())));
            }
            desde = m.end();
            String marcador = m.group(1);
            if (marcador.startsWith("if")) {
                String condicion = m.group(2).trim();
                if (condicion.isEmpty()) {
                    throw new ErrorDominio("Fragmento condicional sin condición: '" + m.group() + "'");
                }
                pila.push(new Marco(AnalizadorExpresiones.analizar(condicion), condicion));
            } else if (marcador.equals("else")) {
                if (pila.isEmpty()) {
                    throw new ErrorDominio("Marcador <!-- else --> sin <!-- if --> correspondiente");
                }
                if (pila.peek().enElse) {
                    throw new ErrorDominio("Marcador <!-- else --> duplicado en <!-- if " + pila.peek().textoCondicion + " -->");
                }
                pila.peek().enElse = true;
            } else {
                if (pila.isEmpty()) {
                    throw new ErrorDominio("Marcador <!-- endif --> sin <!-- if --> correspondiente");
                }
                Marco cerrado = pila.pop();
                List<Nodo> padre = pila.isEmpty() ? raiz : pila.peek().actual();
                padre.add(new Condicional(cerrado.condicion, List.copyOf(cerrado.entonces), List.copyOf(cerrado.sino)));
            }
        }
        if (!pila.isEmpty()) {
            throw new ErrorDominio("Falta <!-- endif --> para <!-- if " + pila.peek().textoCondicion + " -->");
        }
        if (desde < texto.length()) {
            raiz.add(new Texto(texto.substring(desde)));
        }
        return new PlantillaGuia(List.copyOf(raiz));
    }

    /** Resuelve los fragmentos según los conceptos conocidos por el estudiante. */
    public String resolver(Predicate<String> conocido) {
        StringBuilder salida = new StringBuilder();
        resolver(raiz, conocido, salida);
        return salida.toString().strip();
    }

    /** Conceptos referenciados por las condiciones de los fragmentos. */
    public Set<String> referencias() {
        Set<String> ids = new LinkedHashSet<>();
        referencias(raiz, ids);
        return ids;
    }

    private static void resolver(List<Nodo> nodos, Predicate<String> conocido, StringBuilder salida) {
        for (Nodo nodo : nodos) {
            if (nodo instanceof Texto t) {
                salida.append(t.contenido());
            } else if (nodo instanceof Condicional c) {
                resolver(c.condicion().evaluar(conocido) ? c.entonces() : c.sino(), conocido, salida);
            }
        }
    }

    private static void referencias(List<Nodo> nodos, Set<String> ids) {
        for (Nodo nodo : nodos) {
            if (nodo instanceof Condicional c) {
                c.condicion().recolectarReferencias(ids);
                referencias(c.entonces(), ids);
                referencias(c.sino(), ids);
            }
        }
    }
}
