package Aha;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Analizador descendente recursivo de las expresiones de requisitos de AHA.
 * Gramática (precedencia: not, luego and, luego or):
 * <pre>
 *   expresion := terminoY ( "or" terminoY )*
 *   terminoY  := factor ( "and" factor )*
 *   factor    := "not" factor | "(" expresion ")" | ID
 * </pre>
 * Un texto vacío o en blanco equivale a verdadero (siempre deseable).
 */
public final class AnalizadorExpresiones {

    private record Token(String texto, int posicion) {
        boolean es(String palabra) {
            return texto.toLowerCase(Locale.ROOT).equals(palabra);
        }

        boolean esPalabraClave() {
            return es("and") || es("or") || es("not");
        }
    }

    private final String fuente;
    private final List<Token> tokens;
    private int indice = 0;

    private AnalizadorExpresiones(String fuente) {
        this.fuente = fuente;
        this.tokens = tokenizar(fuente);
    }

    public static Expresion analizar(String texto) {
        if (texto == null || texto.isBlank()) {
            return new Expresion.Verdadero();
        }
        AnalizadorExpresiones analizador = new AnalizadorExpresiones(texto);
        Expresion resultado = analizador.expresion();
        if (analizador.indice < analizador.tokens.size()) {
            Token sobrante = analizador.tokens.get(analizador.indice);
            throw analizador.error("se encontró '" + sobrante.texto() + "' sobrante en la posición " + sobrante.posicion());
        }
        return resultado;
    }

    /** Indica si un texto puede usarse como identificador de concepto. */
    public static boolean esIdentificadorValido(String id) {
        if (id == null || !id.matches("[A-Za-z0-9_-]+")) {
            return false;
        }
        String minusculas = id.toLowerCase(Locale.ROOT);
        return !minusculas.equals("and") && !minusculas.equals("or") && !minusculas.equals("not");
    }

    private Expresion expresion() {
        Expresion izquierda = terminoY();
        while (siguienteEs("or")) {
            indice++;
            izquierda = new Expresion.O(izquierda, terminoY());
        }
        return izquierda;
    }

    private Expresion terminoY() {
        Expresion izquierda = factor();
        while (siguienteEs("and")) {
            indice++;
            izquierda = new Expresion.Y(izquierda, factor());
        }
        return izquierda;
    }

    private Expresion factor() {
        if (indice >= tokens.size()) {
            throw error("se esperaba un concepto, 'not' o '(' al final de la expresión");
        }
        Token token = tokens.get(indice);
        if (token.es("not")) {
            indice++;
            return new Expresion.No(factor());
        }
        if (token.texto().equals("(")) {
            indice++;
            Expresion interior = expresion();
            if (indice >= tokens.size() || !tokens.get(indice).texto().equals(")")) {
                throw error("falta ')' para el '(' de la posición " + token.posicion());
            }
            indice++;
            return interior;
        }
        if (token.texto().equals(")") || token.esPalabraClave()) {
            throw error("se esperaba un concepto y se encontró '" + token.texto() + "' en la posición " + token.posicion());
        }
        indice++;
        return new Expresion.Ref(token.texto());
    }

    private boolean siguienteEs(String palabra) {
        return indice < tokens.size() && tokens.get(indice).es(palabra);
    }

    private List<Token> tokenizar(String texto) {
        List<Token> resultado = new ArrayList<>();
        int i = 0;
        while (i < texto.length()) {
            char c = texto.charAt(i);
            if (Character.isWhitespace(c)) {
                i++;
            } else if (c == '(' || c == ')') {
                resultado.add(new Token(String.valueOf(c), i));
                i++;
            } else if (Character.isLetterOrDigit(c) || c == '_' || c == '-') {
                int inicio = i;
                while (i < texto.length()
                        && (Character.isLetterOrDigit(texto.charAt(i)) || texto.charAt(i) == '_' || texto.charAt(i) == '-')) {
                    i++;
                }
                resultado.add(new Token(texto.substring(inicio, i), inicio));
            } else {
                throw error("carácter inesperado '" + c + "' en la posición " + i);
            }
        }
        return resultado;
    }

    private ErrorDominio error(String detalle) {
        return new ErrorDominio("Expresión de requisitos mal formada \"" + fuente + "\": " + detalle);
    }
}
