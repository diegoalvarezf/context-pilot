export { ContextEngine, toProjectPath, DEFAULT_CHECK_MIN_SCORE } from "./engine.js";
export { parseNameStatus, readWorkingChanges } from "./history/diff.js";
export { openDatabase } from "./storage/sqlite.js";
export { pilot, rankPilotFiles, estimateTokens, DEFAULT_PILOT_BUDGET } from "./pilot/pilot.js";
export { searchFiles, terms, identifiers } from "./pilot/search.js";
export { formatOutline, formatFindSymbol } from "./pilot/format.js";
export { benchPilot, DEFAULT_BENCH_COMMITS } from "./pilot/bench.js";
export { screenPrompt, mapForPrompt, userWords, PROMPT_MIN_CONFIDENCE, PROMPT_BUDGET } from "./pilot/task.js";
export type { NotATask, Screened, PromptMap } from "./pilot/task.js";
export type { BenchOptions, BenchReport, BenchCommit } from "./pilot/bench.js";
export { extractSymbols, signatureOf } from "./symbols/extract.js";
export type { SymbolDef, SymbolRef, SymbolKind } from "./symbols/extract.js";
export { parseGitLog, gitHooksDir } from "./history/git.js";
export {
  mineCommits,
  combineCoChanges,
  defaultIgnore,
  DEFAULT_MIN_SUPPORT,
  DEFAULT_MIN_CONFIDENCE,
} from "./history/cochange.js";
export type { CombineMethod } from "./history/cochange.js";
export { computeImpact, isTestFile, testStem, describeSignal, IMPACT_WEIGHTS } from "./impact/impact.js";
export { ImportResolver, resolveFileImports } from "./indexer/imports.js";
export type { ImportEdge } from "./indexer/imports.js";
export { backtestCoChanges, backtestRepo, DEFAULT_TEST_COMMITS } from "./history/backtest.js";
export type {
  BacktestOptions,
  BacktestReport,
  BacktestMetrics,
  CalibrationBucket,
  CalibrationReport,
  CalibrationThreshold,
} from "./history/backtest.js";
export { isRecentHandoff, formatHandoffHeader } from "./handoff.js";
export type {
  IContextEngine,
  PilotQuery,
  PilotResult,
  PilotFile,
  OutlineSymbol,
  OutlineResponse,
  FindSymbolResponse,
  IndexResult,
  StatusResult,
  SubgraphResult,
  HistoryResult,
  HistoryStatus,
  CoChangeQuery,
  CoChangeResponse,
  CoChangeResult,
  CoChangeSource,
  ImpactQuery,
  CheckQuery,
  CheckResponse,
  WorkingChange,
  ImpactResponse,
  ImpactResult,
  ImpactSignal,
  ImpactSignalKind,
  Chunk,
  GraphNode,
  GraphEdge,
  RecordUsageParams,
  UsageStats,
  UsageSummary,
  HandoffState,
  HandoffNote,
  SetHandoffParams,
  GetHandoffParams,
  GetHandoffResult,
} from "./types.js";
export { isIgnoredPath, loadIgnoredPaths, looksMinified } from "./indexer/ignore.js";
export {
  cargarReglas,
  mezclar,
  ficheroReglas,
  aplicarAlias,
  rutasAntiguas,
  esRutaVieja,
  pasoParaAgente,
  REGLAS_POR_DEFECTO,
  reglasPorDefecto,
  idiomaDe,
  tx,
  AGENTES_PLUGIN,
  esPlugin,
} from "./orquestador/reglas.js";
export type { Idioma, Reglas, Nivel, ReglaPolicia, ReglaGuia, PerfilAgente, ReglasMedico, TipoAccion } from "./orquestador/reglas.js";
export {
  NOMBRES_AGENTES,
  NIVELES_AGENTE,
  PREFIJO_MCP_PLUGIN,
  PREFIJO_MCP_LOCAL,
  definicionAgente,
  definicionesAgentes,
  carpetaAgentesClaude,
  agentesInstalados,
  conMarca,
  leerMarca,
  esRevisorPropio,
} from "./orquestador/agentes.js";
export type { NivelAgente, DefinicionAgente, MarcaAgente } from "./orquestador/agentes.js";
export { normalizar, raices, contieneFrase } from "./orquestador/texto.js";
export { clasificar, filasMapa, elegirMapa, lineaRuta } from "./orquestador/guia.js";
export type { Clasificacion, FilaMapa, MapaElegido } from "./orquestador/guia.js";
export { leerRunbooks, elegirRunbooks, dirsRunbooks, lineasRunbook, parsearRunbook, MAX_RUNBOOKS } from "./orquestador/runbooks.js";
export type { Runbook, RunbookElegido } from "./orquestador/runbooks.js";
export { leerLecciones, leccionesPara } from "./orquestador/lecciones.js";
export type { Leccion, LeccionPuntuada } from "./orquestador/lecciones.js";
export { componerBrief, BRIEF_MIN_CONFIDENCE } from "./orquestador/brief.js";
export { contextoInicial, contarCodigo, pendientesDe, textoPendientes, MAX_INICIO, MIN_FICHEROS_MAPA } from "./orquestador/inicio.js";
export type { Inicio, Pendiente } from "./orquestador/inicio.js";
export { listarCopias, restaurarCopia } from "./orquestador/copias.js";
export type { Copia } from "./orquestador/copias.js";
export type { Brief, BriefInput } from "./orquestador/brief.js";
export {
  evaluarAccion,
  raizProyecto,
  configDeploy,
  esProtegido,
  copiarAntesDeEditar,
  carpetaCopias,
  BASE_COPIAS,
  validarSintaxis,
  comentariosQueNarran,
  avisoComentarios,
  comandoDeEscritura,
} from "./orquestador/policia.js";
export type { Accion, Veredicto } from "./orquestador/policia.js";
export {
  ESTADO_MEDICO_VACIO,
  tokensDeContexto,
  revisarSesion,
  registrar,
  revisarCierre,
  filtrarDichos,
  raizConMapa,
  esEdicion,
  esTerminal,
  esCodigo,
} from "./orquestador/medico.js";
export type { EstadoMedico, Hallazgo, LlamadaHerramienta, AvisoSesion } from "./orquestador/medico.js";
export {
  leerProyectos,
  ficheroProyectos,
  proyectoDe,
  tablasEn,
  usosDeTabla,
  cruceEntreProyectos,
  describirProyecto,
  reglasParaAgente,
} from "./orquestador/conocimiento.js";
export type { Proyecto, UsoTabla, Cruce } from "./orquestador/conocimiento.js";
export { plantillaProyectos, crearProyectosMd, crearDeployJson, PLANTILLA_DEPLOY } from "./orquestador/plantillas.js";
export { desplegar, leerConfigDeploy, parsearConfigDeploy, validadorDe, validarFichero, coincidePatron, clavesNoSoportadas, deployCompatible, ErrorDeploy } from "./orquestador/despliegue.js";
export type { ConfigDeploy, DestinoDeploy, Ejecutar, ResultadoProceso, ResultadoDeploy, OpcionesDeploy } from "./orquestador/despliegue.js";
