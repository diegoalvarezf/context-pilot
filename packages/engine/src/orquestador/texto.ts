import { fold } from "../pilot/lang.js";

// Utilidades de texto (español e inglés) para casar peticiones con mapas, lecciones y reglas.

/** minúsculas, sin tildes, solo letras/números y espacios simples */
export function normalizar(s: string): string {
  return fold(s.toLowerCase())
    .replace(/ñ/g, "n")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const VACIAS = new Set(
  (
    "para pero como cuando donde desde hasta sobre entre este esta estos estas esto aquel aquella cual cuales " +
    "que quien porque pues tambien solo muy mas menos todo toda todos todas otro otra otros otras cada mismo misma " +
    "hace hacer hecho tiene tener tengo hemos haber habia sido estar esta estan sera puede pueden debe deben " +
    "antes despues ahora luego bien vale gracias favor mira dime quiero queria necesito porfa usuario usuarios " +
    "cliente clientes hoy ayer dias fecha the and with from that this have what when where which " +
    "about after again also because before being between could does doing during each into just like make more most much need only other over " +
    "please same should some such than them then there these they those through under very want were will would your user users customer customers " +
    "today yesterday days date thanks look tell"
  ).split(" ")
);

/** Raíces (6 letras) de las palabras con contenido */
export function raices(s: string): string[] {
  return [
    ...new Set(
      normalizar(s)
        .split(" ")
        .filter((w) => w.length >= 4 && !VACIAS.has(w) && !/^\d+$/.test(w))
        .map((w) => w.slice(0, 6))
    ),
  ];
}

/** ¿Aparece la frase (normalizada) como palabras completas en el texto (normalizado)? */
export function contieneFrase(textoNorm: string, frase: string): boolean {
  const f = normalizar(frase);
  if (!f) return false;
  return (" " + textoNorm + " ").includes(" " + f + " ") || (f.length >= 5 && (" " + textoNorm).includes(" " + f));
}
