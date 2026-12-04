// Entrada ligera del orquestador para los hooks que corren en cada herramienta (pre/post):
// sin SQLite ni tree-sitter, para no pagar la carga del motor en cada llamada.
export * from "./reglas.js";
export * from "./agentes.js";
export * from "./texto.js";
export * from "./policia.js";
export * from "./medico.js";
