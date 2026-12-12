/** Statistics copy is locale-owned; measurements and units use these templates. */

/** zh Statistics dictionary. */
export const zh = {
  "view.stats": "统计",
  "column.scope": "轮次 / 步骤",
  "column.context": "上下文",
  "column.output": "输出",
  "column.cache": "缓存命中",
  "column.ttft": "首 token",
  "column.model": "模型用时",
  "column.tool": "工具用时",
  "column.tps": "输出速度",
  "column.time": "总用时",
  "turn.label": "第 {turn} 轮",
  "step.label": "第 {step} 步",
  "empty": "当前窗口里还没有可以测量的步骤。",
  "step.partial": "起止未知",
  "state.running": "进行中",
  "state.interrupted": "中断",
  "loadOlder": "↑",
  "loadOlder.loading": "正在加载更早的轮次…",
  "loadOlder.failed": "加载失败，重试",
  "format.number": "{value}",
  "format.duration": "{value} ms",
  "format.percent": "{value}%",
  "format.speed": "{value} tok/s",
  "format.unknown": "—"
} satisfies Record<string, string>

/** Statistics namespace key union. */
export type StatsKey = keyof typeof zh

/** en Statistics dictionary. */
export const en = {
  "view.stats": "Statistics",
  "column.scope": "Turn / step",
  "column.context": "Context",
  "column.output": "Output",
  "column.cache": "Cache hit",
  "column.ttft": "First token",
  "column.model": "Model time",
  "column.tool": "Tool time",
  "column.tps": "Output speed",
  "column.time": "Total time",
  "turn.label": "Turn {turn}",
  "step.label": "Step {step}",
  "empty": "No measurable step in the current window.",
  "step.partial": "start unknown",
  "state.running": "running",
  "state.interrupted": "interrupted",
  "loadOlder": "↑",
  "loadOlder.loading": "Loading earlier turns…",
  "loadOlder.failed": "Load failed, retry",
  "format.number": "{value}",
  "format.duration": "{value} ms",
  "format.percent": "{value}%",
  "format.speed": "{value} tok/s",
  "format.unknown": "—"
} satisfies Record<StatsKey, string>

/** ja Statistics dictionary. */
export const ja = {
  "view.stats": "統計",
  "column.scope": "ターン / ステップ",
  "column.context": "コンテキスト",
  "column.output": "出力",
  "column.cache": "キャッシュヒット",
  "column.ttft": "最初のトークン",
  "column.model": "モデル時間",
  "column.tool": "ツール時間",
  "column.tps": "出力速度",
  "column.time": "合計時間",
  "turn.label": "ターン {turn}",
  "step.label": "ステップ {step}",
  "empty": "現在のウィンドウには計測可能なステップがありません。",
  "step.partial": "開始時刻不明",
  "state.running": "実行中",
  "state.interrupted": "中断",
  "loadOlder": "↑",
  "loadOlder.loading": "以前のターンを読み込み中…",
  "loadOlder.failed": "読み込みに失敗しました。再試行",
  "format.number": "{value}",
  "format.duration": "{value} ms",
  "format.percent": "{value}%",
  "format.speed": "{value} tok/s",
  "format.unknown": "—"
} satisfies Record<StatsKey, string>

/** es Statistics dictionary. */
export const es = {
  "view.stats": "Estadísticas",
  "column.scope": "Turno / paso",
  "column.context": "Contexto",
  "column.output": "Salida",
  "column.cache": "Acierto de caché",
  "column.ttft": "Primer token",
  "column.model": "Tiempo del modelo",
  "column.tool": "Tiempo de herramientas",
  "column.tps": "Velocidad de salida",
  "column.time": "Tiempo total",
  "turn.label": "Turno {turn}",
  "step.label": "Paso {step}",
  "empty": "No hay pasos medibles en la ventana actual.",
  "step.partial": "inicio desconocido",
  "state.running": "en curso",
  "state.interrupted": "interrumpido",
  "loadOlder": "↑",
  "loadOlder.loading": "Cargando turnos anteriores…",
  "loadOlder.failed": "Error al cargar, reintentar",
  "format.number": "{value}",
  "format.duration": "{value} ms",
  "format.percent": "{value}%",
  "format.speed": "{value} tok/s",
  "format.unknown": "—"
} satisfies Record<StatsKey, string>

/** fr Statistics dictionary. */
export const fr = {
  "view.stats": "Statistiques",
  "column.scope": "Tour / étape",
  "column.context": "Contexte",
  "column.output": "Sortie",
  "column.cache": "Taux de cache",
  "column.ttft": "Premier jeton",
  "column.model": "Temps du modèle",
  "column.tool": "Temps des outils",
  "column.tps": "Vitesse de sortie",
  "column.time": "Temps total",
  "turn.label": "Tour {turn}",
  "step.label": "Étape {step}",
  "empty": "Aucune étape mesurable dans la fenêtre actuelle.",
  "step.partial": "début inconnu",
  "state.running": "en cours",
  "state.interrupted": "interrompu",
  "loadOlder": "↑",
  "loadOlder.loading": "Chargement des tours précédents…",
  "loadOlder.failed": "Échec du chargement, réessayer",
  "format.number": "{value}",
  "format.duration": "{value} ms",
  "format.percent": "{value}%",
  "format.speed": "{value} tok/s",
  "format.unknown": "—"
} satisfies Record<StatsKey, string>

/** de Statistics dictionary. */
export const de = {
  "view.stats": "Statistik",
  "column.scope": "Runde / Schritt",
  "column.context": "Kontext",
  "column.output": "Ausgabe",
  "column.cache": "Cache-Treffer",
  "column.ttft": "Erstes Token",
  "column.model": "Modellzeit",
  "column.tool": "Werkzeugzeit",
  "column.tps": "Ausgabetempo",
  "column.time": "Gesamtzeit",
  "turn.label": "Runde {turn}",
  "step.label": "Schritt {step}",
  "empty": "Im aktuellen Fenster gibt es keinen messbaren Schritt.",
  "step.partial": "Beginn unbekannt",
  "state.running": "Läuft",
  "state.interrupted": "Unterbrochen",
  "loadOlder": "↑",
  "loadOlder.loading": "Frühere Runden werden geladen…",
  "loadOlder.failed": "Laden fehlgeschlagen, erneut versuchen",
  "format.number": "{value}",
  "format.duration": "{value} ms",
  "format.percent": "{value}%",
  "format.speed": "{value} tok/s",
  "format.unknown": "—"
} satisfies Record<StatsKey, string>

/** ru Statistics dictionary. */
export const ru = {
  "view.stats": "Статистика",
  "column.scope": "Ход / шаг",
  "column.context": "Контекст",
  "column.output": "Вывод",
  "column.cache": "Попадание в кэш",
  "column.ttft": "Первый токен",
  "column.model": "Время модели",
  "column.tool": "Время инструментов",
  "column.tps": "Скорость вывода",
  "column.time": "Общее время",
  "turn.label": "Ход {turn}",
  "step.label": "Шаг {step}",
  "empty": "В текущем окне нет шагов, которые можно измерить.",
  "step.partial": "начало неизвестно",
  "state.running": "выполняется",
  "state.interrupted": "прервано",
  "loadOlder": "↑",
  "loadOlder.loading": "Загрузка более ранних ходов…",
  "loadOlder.failed": "Не удалось загрузить, повторите",
  "format.number": "{value}",
  "format.duration": "{value} ms",
  "format.percent": "{value}%",
  "format.speed": "{value} tok/s",
  "format.unknown": "—"
} satisfies Record<StatsKey, string>

/** pt Statistics dictionary. */
export const pt = {
  "view.stats": "Estatísticas",
  "column.scope": "Turno / etapa",
  "column.context": "Contexto",
  "column.output": "Saída",
  "column.cache": "Acerto de cache",
  "column.ttft": "Primeiro token",
  "column.model": "Tempo do modelo",
  "column.tool": "Tempo de ferramenta",
  "column.tps": "Velocidade de saída",
  "column.time": "Tempo total",
  "turn.label": "Turno {turn}",
  "step.label": "Etapa {step}",
  "empty": "Nenhuma etapa mensurável na janela atual.",
  "step.partial": "início desconhecido",
  "state.running": "Em execução",
  "state.interrupted": "Interrompido",
  "loadOlder": "↑",
  "loadOlder.loading": "Carregando turnos anteriores…",
  "loadOlder.failed": "Falha ao carregar, tentar novamente",
  "format.number": "{value}",
  "format.duration": "{value} ms",
  "format.percent": "{value}%",
  "format.speed": "{value} tok/s",
  "format.unknown": "—"
} satisfies Record<StatsKey, string>

/** Statistics namespace. */
export const NS = 'stats'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Loaded-window Statistics view copy. */
    stats: StatsKey
  }
}
