/**
 * bailan-expert-orchestrator — client bundle（专家来源设置面板 + 输入框专家选择器）
 *
 * 宿主装载契约（对照 dsh-client-modules 校验与 MichengAI/dsh-agency-agents 先例）：
 *   - CJS 包裹：banner `window.__ModuleLoader__.load({ id, factory: (require) => {`，
 *     footer `return module.exports; } });`; platform externals: react,
 *     @deepseek-ai/dsh-client-ui-primitives, and optional react-dom for portals.
 *   - 入口导出 `inject`（宿主客户端服务名数组）与 `apply(ctx) => disposer`。
 *   - 面板注册：`ctx.slots.inject('settings.section', () => ctx.slots.register({name,id,order,label,locale,icon}, render))`。
 *   - 输入框芯片：`ctx.slots.inject('conversation.input.left', () => ctx.slots.register({name,id,order,locale,inject}, render))`
 *     ——会话级 list slot，位于权限芯片之后；用户在此为当前会话指定专家或团队。
 *   - 数据通道：Typert Remote（`ctx.remote.$mount(TYPERT_REMOTE)` 后 `ctx.get('remote.expertSources')`）；
 *     所有写操作经 Remote 调 host 侧，host 落 profile settings.yaml 顶层 `expert-sources` 键
 *     （ctx.settings.installSection/mutate，乐观锁 revision 随快照返回）。
 *   - 严格 descriptor 与 host 共用本文件导出的 EXPERT_SOURCES_DESCRIPTORS，避免两侧契约漂移；
 *     codec 同时带 `create()`（alpha.2）与 `schema`（alpha.1）两种形态（本机宿主 0.1.6-alpha.1）。
 *
 * Remote 契约（与 docs/source-management-design.md 最小接口清单及 host lib/remote.js 方法集对应）：
 *   namespace/service 均为 `expertSources`；descriptor id 形如
 *   `bailan-expert-orchestrator#expertSources/<method>`。方法集：
 *     getSources()                                        → SourcesSnapshot
 *     addSource(input{url,name}, expectedRevision)        → SourcesSnapshot
 *     removeSource(id, expectedRevision)                  → SourcesSnapshot
 *     setSourceEnabled(id, enabled, expectedRevision, ackRisks)  → SourcesSnapshot
 *       （M3 安全确认门：非注册表来源首次启用，未携带 ackRisks:true 时 host 返回
 *        需确认标记且不生效；客户端弹确认对话框（告知：第三方来源 persona 将进入
 *        模型上下文，已过自动扫描但非安全审查），用户确认后带 ackRisks:true 重发，
 *        拒绝则保持停用。停用与注册表来源不受影响。最终签名以 host 侧投递说明为准。）
 *     downloadSource(id, channel<'github'|'cdn'>, rev, ackScan)  → SourcesSnapshot
 *       （下载扫描确认门：sha256 验签通过但内容扫描命中时，host 返回 scanFindings +
 *        confirmRequired 标记且不落地安装；客户端弹双语警告对话框（列命中明细，明示
 *        「已过 sha256 验签；内容为第三方 persona，自动扫描非安全审查」），确认后带
 *        ackScan:true 重发，取消则中止。skippedSymlinks 清单随快照返回，来源行内展示。
 *        标记/字段命名以 host 侧投递说明为准，客户端按宽松形态兼容。）
 *     updateSource(id, channel<'github'|'cdn'>, rev, ackScan)    → SourcesSnapshot（同上扫描确认门）
 *     setMirrorPrefixes(prefixes: string[], rev)          → SourcesSnapshot
 *     setDedupChoice(key, sourceId, rev)                  → SourcesSnapshot
 *       （T4 智能去重：pin 某去重组的代表来源；key 为快照 dedupGroups[].key
 *        不透明字符串原样回传，sourceId 必须为组内成员；host 乐观锁拒绝过期 rev。）
 *     clearDedupChoice(key, rev)                          → SourcesSnapshot（恢复默认代表规则）
 *     getComposerState(sessionId, withCatalog)            → ComposerState
 *     setSessionSelection(sessionId, selection{teamId,experts[]}) → ComposerState
 *     saveTeam(input{id?,name,description,members[]}, expectedRevision, sessionId) → ComposerState
 *     deleteTeam(teamId, expectedRevision, sessionId)     → ComposerState
 *       （输入框专家选择器，host 真相 lib/teams.js：ComposerState = {revision, catalog,
 *        experts[], teams[], selection{teamId,experts[]}, maxMembers, maxTeams}；
 *        专家引用 {source,file} 即合并花名册的行身份。团队全局保存、乐观锁
 *        revision（与来源快照的 revision 无关）；会话选择按会话保存、后写覆盖。
 *        选择不改任何工具行为：host 把它渲染成该会话的运行时上下文，主代理据此
 *        用 summon_expert(s) 委派。）
 *   快照新增顶层 `dedupGroups[]`（仅含启用来源中 >1 成员的组：
 *     {key, members:[{sourceId,file,name,title}], representative:{sourceId,file}, rule}，
 *     rule ∈ agency-path-pair(中英对照) | mixed | name-match(同名)；非代表成员在
 *     merged 花名册标注 shadowed，仅展示降级、不动文件）与 `recommendedNote`
 *     （registry 顶层双语推荐说明透传）；registry 来源行新增 `recommended` 标记。
 *   下载/验签/安全扫描均在 host 侧执行（UI 不直接发起 GitHub 请求，规避浏览器 CORS）。
 *   cordis.patch.yml 需由 host 侧插入根服务 `expert-sources-remote → bailan-expert-orchestrator/remote`。
 */

window.__ModuleLoader__.load({
	id: "bailan-expert-orchestrator",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;

		//#region Platform externals (React and shared UI primitives)
		var reactModule = require("react");
		var React = reactModule != null && typeof reactModule.createElement === "function"
			? reactModule
			: reactModule.default;
		if (React == null || typeof React.createElement !== "function") {
			throw new Error("bailan-expert-orchestrator client: react 不可用");
		}
		/**
		 * react-dom（同在平台冻结表内）仅用于输入框专家选择器的浮层 portal：输入框
		 * 工具行是 CSS 容器（layout containment），其内 position:fixed 不再相对视口，
		 * 浮层必须挂到 body。取不到 createPortal 时退回就地渲染，不影响其余功能。
		 */
		var createPortal = null;
		try {
			var reactDomModule = require("react-dom");
			var reactDom = reactDomModule != null && typeof reactDomModule.createPortal === "function"
				? reactDomModule
				: reactDomModule != null ? reactDomModule.default : null;
			if (reactDom != null && typeof reactDom.createPortal === "function") createPortal = reactDom.createPortal;
		} catch (cause) {
			createPortal = null;
		}
		//#endregion

		//#region 常量
		var PLUGIN_ID = "bailan-expert-orchestrator";
		var NS = "expertSources";
		var SLOT_ID = "expert-sources";
		var DEPLOY_ROW = "dsh-expert-orchestrator";
		var REMOTE_NS = "expertSources";
		/** 宿主内置来源 id：不可停用、不可删除。 */
		var BUILTIN_SOURCE_ID = "bundled-core";
		/** legacy 迁移冻结来源：host 侧拒删（随包迁移数据），UI 隐藏删除按钮。 */
		var LEGACY_SOURCE_ID = "legacy-adapted";
		/**
		 * 默认镜像前缀（与 host 侧 source-registry.json defaults 对齐）：
		 * host 实际链为用户选择来源的 GitHub 直连优先 → 此处镜像前缀按序回退，
		 * 下载后 sha256 验签；jsDelivr 不支持 archive，不在回退链内。
		 */
		var DEFAULT_MIRROR_PREFIXES = [
			"https://ghproxy.net/",
			"https://gh-proxy.com/",
		];
		/** 来源状态枚举（与 host 侧快照契约一致）。 */
		var SOURCE_STATUSES = ["idle", "downloading", "verifyFailed", "scanRejected", "error", "ok"];
		/** 下载通道枚举：github=直连优先（镜像兜底）；cdn=镜像优先（直连兜底）。 */
		var DOWNLOAD_CHANNELS = ["github", "cdn"];
		//#endregion

		//#region 极简 schema 校验（替代 zod，供 Typert 严格 codec 使用）
		function vString(min, max) {
			return {
				parse(value) {
					if (typeof value !== "string" || value.length < min || value.length > max) {
						throw new TypeError("expected string(" + min + ".." + max + ")");
					}
					return value;
				},
			};
		}
		function vInt(min) {
			return {
				parse(value) {
					if (typeof value !== "number" || !Number.isInteger(value) || value < min) {
						throw new TypeError("expected int>=" + min);
					}
					return value;
				},
			};
		}
		function vBoolean() {
			return {
				parse(value) {
					if (typeof value !== "boolean") throw new TypeError("expected boolean");
					return value;
				},
			};
		}
		function vArray(item) {
			return {
				parse(value) {
					if (!Array.isArray(value)) throw new TypeError("expected array");
					return value.map((entry) => item.parse(entry));
				},
			};
		}
		function vNullable(inner) {
			return {
				parse(value) {
					if (value === null) return null;
					return inner.parse(value);
				},
			};
		}
		/** 可选字段：缺席（undefined/null）时保持缺席，不参与 parse。 */
		function vOptional(inner) {
			return {
				parse(value) {
					if (value === undefined || value === null) return undefined;
					return inner.parse(value);
				},
			};
		}
		/** 与 zod object 默认行为一致：声明外字段剥离，声明内字段逐个 parse。 */
		function vObject(shape) {
			return {
				parse(value) {
					if (value === null || typeof value !== "object" || Array.isArray(value)) {
						throw new TypeError("expected object");
					}
					var out = {};
					for (var key of Object.keys(shape)) out[key] = shape[key].parse(value[key]);
					return out;
				},
			};
		}
		function vEnum(values) {
			return {
				parse(value) {
					if (typeof value !== "string" || values.indexOf(value) < 0) {
						throw new TypeError("expected one of " + values.join("|"));
					}
					return value;
				},
			};
		}
		//#endregion

		//#region Remote 契约 schema（与 host 侧共用真相）
		var sourceInputSchema = vObject({
			url: vString(1, 512),
			name: vString(0, 80),
		});
		/**
		 * 宽松 finding 记录：host 侧命中明细字段名未冻结（file/rule/detail 等以投递为准），
		 * 逐 key 字符串化并截断，未知字段不拒收（快照解析不得因明细形态漂移而失败）。
		 */
		function vLooseRecord() {
			return {
				parse(value) {
					if (value === null || typeof value !== "object" || Array.isArray(value)) {
						throw new TypeError("expected object");
					}
					var out = {};
					for (var key of Object.keys(value)) {
						var item = value[key];
						if (item == null) continue;
						var text = typeof item === "string" ? item
							: typeof item === "number" || typeof item === "boolean" ? String(item)
							: null;
						if (text !== null) out[key] = text.length > 200 ? text.slice(0, 200) + "…" : text;
					}
					return out;
				},
			};
		}
		var scanFindingSchema = vLooseRecord();
		/** v2.2 行级专家（来源行展开清单 + per-expert 启停）：enabled 为 roster 布尔，
		 *  disabled 为显式停用（host expertEnabled 缺省=启用、只存停用项）。 */
		var fileEntrySchema = vObject({
			file: vString(1, 512),
			slug: vOptional(vString(1, 128)),
			name: vNullable(vString(0, 256)),
			title: vNullable(vString(0, 512)),
			enabled: vBoolean(),
			shadowed: vOptional(vBoolean()),
			disabled: vOptional(vBoolean()),
			custom: vOptional(vBoolean()),
		});
		var sourceEntrySchema = vObject({
			id: vString(1, 128),
			name: vString(1, 128),
			upstream: vString(0, 512),
			license: vString(0, 128),
			installedVersion: vNullable(vString(1, 64)),
			enabled: vBoolean(),
			builtin: vBoolean(),
			status: vEnum(SOURCE_STATUSES),
			statusDetail: vNullable(vString(0, 512)),
			lastUpdated: vNullable(vString(0, 64)),
			// 扫描命中明细/跳过符号链接：host 随快照按行携带（可选，缺席=无）。
			scanFindings: vOptional(vArray(scanFindingSchema)),
			skippedSymlinks: vOptional(vArray(vString(0, 512))),
			// T4 推荐配置：registry 来源行推荐标记（bundled-core 不设；缺席=false）。
			recommended: vOptional(vBoolean()),
			// v2.2 行级专家清单与 custom 伪来源标记（宽松可选，旧 host 不投递）。
			files: vOptional(vArray(fileEntrySchema)),
			custom: vOptional(vBoolean()),
		});
		var conflictEntrySchema = vObject({
			expert: vString(1, 128),
			sources: vArray(vString(1, 128)),
		});
		/** M3/下载扫描确认门标记（快照内 `confirmRequired` 对象；字段宽松可选，兼容 host 投递形态漂移）。 */
		var ackMarkerSchema = vObject({
			id: vOptional(vString(1, 128)),
			method: vOptional(vString(0, 64)),
			ackField: vOptional(vString(0, 64)),
			reason: vOptional(vString(0, 256)),
		});
		/** T4 去重组成员：merged 花名册行级身份（name/title 可缺省，仅透出供 UI 参考）。 */
		var dedupMemberSchema = vObject({
			sourceId: vString(1, 128),
			file: vString(1, 512),
			name: vNullable(vString(0, 256)),
			title: vNullable(vString(0, 512)),
		});
		/**
		 * T4 去重组：仅含启用来源中 >1 成员的组。key 为不透明字符串
		 * （pair:<rel> / name:<norm>），client 原样回传 setDedupChoice；
		 * representative 为默认或用户手动（dedup.choice）选出的代表。
		 */
		var dedupGroupSchema = vObject({
			key: vString(1, 256),
			members: vArray(dedupMemberSchema),
			representative: vObject({ sourceId: vString(1, 128), file: vString(1, 512) }),
			rule: vString(0, 64),
		});
		/** v2.2 自定义专家摘要（顶层 customExperts[]；prompt 不下发只给长度）。 */
		var customExpertSummarySchema = vObject({
			slug: vString(1, 128),
			name: vString(1, 256),
			description: vString(1, 512),
			division: vNullable(vString(0, 64)),
			emoji: vNullable(vString(0, 32)),
			promptLength: vInt(0),
			enabled: vBoolean(),
		});
		/** v2.2 自定义专家详情（getCustom 结果；prompt 全文随行）。 */
		var customExpertDetailSchema = vObject({
			slug: vString(1, 128),
			name: vString(1, 256),
			description: vString(1, 512),
			prompt: vString(1, 21000),
			division: vNullable(vString(0, 64)),
			emoji: vNullable(vString(0, 32)),
			enabled: vBoolean(),
			createdAt: vNullable(vString(0, 64)),
			updatedAt: vNullable(vString(0, 64)),
		});
		/** v2.2 saveCustom 输入（schema 上限放宽，精确校验由 host 产出 Error.key）。 */
		var customExpertInputSchema = vObject({
			slug: vOptional(vString(1, 128)),
			name: vString(1, 256),
			description: vString(1, 500),
			prompt: vString(1, 21000),
			division: vOptional(vNullable(vString(0, 64))),
			emoji: vOptional(vNullable(vString(0, 32))),
		});
		/** v2.2 收口 getExpertContent 结果：只读 persona 正文访问器。 */
		var expertContentSchema = vObject({
			content: vString(1, 200000),
		});
		var sourcesSnapshotSchema = vObject({
			revision: vInt(0),
			sources: vArray(sourceEntrySchema),
			mirrorPrefixes: vArray(vString(0, 256)),
			conflicts: vArray(conflictEntrySchema),
			confirmRequired: vOptional(ackMarkerSchema),
			// 下载扫描确认门：最近一次下载/更新的命中明细与跳过符号链接（顶层兜底，行级优先）。
			scanFindings: vOptional(vArray(scanFindingSchema)),
			skippedSymlinks: vOptional(vArray(vString(0, 512))),
			// T4 智能去重：启用来源中 >1 成员的去重组（缺席=旧 host 投递，按无组渲染）。
			dedupGroups: vOptional(vArray(dedupGroupSchema)),
			// T4 推荐配置：registry 顶层双语推荐说明（缺席/null=无说明）。
			recommendedNote: vOptional(vNullable(vString(0, 1024))),
			// v2.2 自定义专家摘要与降级错误（缺席=旧 host 投递，按空列表渲染）。
			customExperts: vOptional(vArray(customExpertSummarySchema)),
			customExpertsError: vOptional(vNullable(vString(0, 512))),
		});
		var channelParameter = vEnum(DOWNLOAD_CHANNELS);
		var revisionParameter = vInt(0);
		/**
		 * 输入框专家选择器契约（host 真相：lib/teams.js）。专家引用 ref = {source, file}
		 * 即合并花名册的行身份；名称/标题由 host 读取时现场解析，available=false 表示
		 * 该成员当前不可召唤（来源被停用/移除、专家被停用或被去重遮蔽）。
		 */
		var expertRefSchema = vObject({
			source: vString(1, 128),
			file: vString(1, 512),
		});
		var composerExpertSchema = vObject({
			source: vString(1, 128),
			file: vString(1, 512),
			name: vNullable(vString(0, 256)),
			title: vNullable(vString(0, 512)),
			sourceName: vNullable(vString(0, 128)),
		});
		var composerMemberSchema = vObject({
			source: vString(1, 128),
			file: vString(1, 512),
			name: vNullable(vString(0, 256)),
			title: vNullable(vString(0, 512)),
			available: vBoolean(),
		});
		var composerTeamSchema = vObject({
			id: vString(1, 64),
			name: vString(1, 80),
			description: vString(0, 600),
			members: vArray(composerMemberSchema),
		});
		/** ComposerState：revision 为 teams.json 乐观锁（与来源快照的 revision 相互独立）；
		 *  catalog=false 时 experts 为空（芯片挂载时的轻量读取，打开浮层才取全量名单）。 */
		var composerStateSchema = vObject({
			revision: vInt(0),
			catalog: vBoolean(),
			experts: vArray(composerExpertSchema),
			teams: vArray(composerTeamSchema),
			selection: vObject({
				teamId: vNullable(vString(1, 64)),
				experts: vArray(composerMemberSchema),
			}),
			maxMembers: vInt(1),
			maxTeams: vInt(1),
		});
		var selectionInputSchema = vObject({
			teamId: vNullable(vString(1, 64)),
			experts: vArray(expertRefSchema),
		});
		var teamInputSchema = vObject({
			id: vOptional(vString(1, 64)),
			name: vString(1, 80),
			description: vString(0, 600),
			members: vArray(expertRefSchema),
		});
		var sessionIdParameter = vString(1, 128);
		//#endregion

		//#region Typert Remote 严格 descriptor（host/client 共用；形态对照 agency-agents remote-contract）
		function strictCodec(typeSymbol, schema) {
			return { mode: "strict", typeSymbol: typeSymbol, create: () => schema, schema: schema };
		}
		function jsonParameter(name, typeSymbol, schema) {
			return { name: name, wire: name, source: "json", codec: strictCodec(typeSymbol, schema) };
		}
		function sourceMethod(method, parameters, resultSchema, namespace = REMOTE_NS) {
			return {
				id: PLUGIN_ID + "#" + namespace + "/" + method,
				service: namespace,
				namespace: namespace,
				method: method,
				invocation: { kind: "direct" },
				parameters: parameters,
				result: strictCodec("ExpertSourcesState", resultSchema || sourcesSnapshotSchema),
			};
		}
		var EXPERT_SOURCES_DESCRIPTORS = [
			sourceMethod("getSources", []),
			sourceMethod("addSource", [jsonParameter("input", "ExpertSourceInput", sourceInputSchema), jsonParameter("expectedRevision", "number", revisionParameter)]),
			sourceMethod("removeSource", [jsonParameter("id", "string", vString(1, 128)), jsonParameter("expectedRevision", "number", revisionParameter)]),
			sourceMethod("setSourceEnabled", [jsonParameter("id", "string", vString(1, 128)), jsonParameter("enabled", "boolean", vBoolean()), jsonParameter("expectedRevision", "number", revisionParameter), jsonParameter("ackRisks", "boolean", vBoolean())]),
			sourceMethod("downloadSource", [jsonParameter("id", "string", vString(1, 128)), jsonParameter("channel", "string", channelParameter), jsonParameter("expectedRevision", "number", revisionParameter), jsonParameter("ackScan", "boolean", vBoolean())]),
			sourceMethod("updateSource", [jsonParameter("id", "string", vString(1, 128)), jsonParameter("channel", "string", channelParameter), jsonParameter("expectedRevision", "number", revisionParameter), jsonParameter("ackScan", "boolean", vBoolean())]),
			sourceMethod("setMirrorPrefixes", [jsonParameter("prefixes", "string[]", vArray(vString(0, 256))), jsonParameter("expectedRevision", "number", revisionParameter)]),
			// T4 智能去重：key 为快照 dedupGroups[].key（不透明字符串，≤256 与 host assertDedupKey 对齐），
			// sourceId 必须为组内成员（host 侧拒绝非成员）；与既有变更方法同型乐观锁。
			sourceMethod("setDedupChoice", [jsonParameter("key", "string", vString(1, 256)), jsonParameter("sourceId", "string", vString(1, 128)), jsonParameter("expectedRevision", "number", revisionParameter)]),
			sourceMethod("clearDedupChoice", [jsonParameter("key", "string", vString(1, 256)), jsonParameter("expectedRevision", "number", revisionParameter)]),
			// v2.2 自定义专家 CRUD 与 per-expert 启停（Agency expert-library 语义；
			// 错误按 host Error.key（invalid/duplicate/limit/readonly/conflict/missing）双语分支渲染。
			// custom 伪来源的启停走 saveCustom 的 enabled 参数（setExpertEnabled 对其 readonly 拒绝）。
			sourceMethod("saveCustom", [jsonParameter("input", "CustomExpertInput", customExpertInputSchema), jsonParameter("enabled", "boolean", vBoolean()), jsonParameter("expectedRevision", "number", revisionParameter)]),
			sourceMethod("deleteCustom", [jsonParameter("slug", "string", vString(1, 128)), jsonParameter("expectedRevision", "number", revisionParameter)]),
			// P7：清空软删除记录（无实变不 bump revision）。RPC 契约先到位；
			// 设置面板「清空已删除」按钮 UI 接线为移交项（T7/后续）。
			sourceMethod("cleanupCustomDeleted", [jsonParameter("expectedRevision", "number", revisionParameter)]),
			sourceMethod("getCustom", [jsonParameter("slug", "string", vString(1, 128))], customExpertDetailSchema),
			sourceMethod("setExpertEnabled", [jsonParameter("ref", "ExpertEnableRef", vObject({ sourceId: vString(1, 128), file: vString(1, 512) })), jsonParameter("enabled", "boolean", vBoolean()), jsonParameter("expectedRevision", "number", revisionParameter)]),
			// v2.2 收口 getExpertContent：只读 persona 正文（custom 伪来源 host 拒绝；
			// 路径穿越/缺失由 host seatbelt 按 missing 拒绝）。独立 result codec。
			sourceMethod("getExpertContent", [jsonParameter("ref", "ExpertEnableRef", vObject({ sourceId: vString(1, 128), file: vString(1, 512) }))], expertContentSchema),
			// 输入框专家选择器：本会话指定的专家/团队 + 团队 CRUD（host lib/teams.js）。
			// 团队变更走 teams.json 乐观锁（expectedRevision 取 ComposerState.revision）；
			// 会话选择按会话 last-write-wins。错误沿用 host Error.key 双语分支。
			sourceMethod("getComposerState", [jsonParameter("sessionId", "string", sessionIdParameter), jsonParameter("withCatalog", "boolean", vBoolean())], composerStateSchema),
			sourceMethod("setSessionSelection", [jsonParameter("sessionId", "string", sessionIdParameter), jsonParameter("selection", "ExpertSelectionInput", selectionInputSchema)], composerStateSchema),
			sourceMethod("saveTeam", [jsonParameter("input", "ExpertTeamInput", teamInputSchema), jsonParameter("expectedRevision", "number", revisionParameter), jsonParameter("sessionId", "string", sessionIdParameter)], composerStateSchema),
			sourceMethod("deleteTeam", [jsonParameter("teamId", "string", vString(1, 64)), jsonParameter("expectedRevision", "number", revisionParameter), jsonParameter("sessionId", "string", sessionIdParameter)], composerStateSchema),
		];
		var importKindSchema = vEnum(["expert", "skill"]);
		var importName = vString(1, 64);
		var importInput = vObject({ kind: importKindSchema, source: vString(1, 160), text: vString(1, 65536) });
		var importPreview = vObject({ kind: importKindSchema, name: importName, description: vString(1, 512), version: vString(1, 64), source: vString(1, 160),
			path: vString(1, 128), body: vString(1, 65536), requiresSkills: vArray(importName), missing: vArray(importName),
			directory: vString(1, 32768), conflict: vBoolean(), token: vString(64, 64) });
		var importParameters = [jsonParameter("sessionId", "string", sessionIdParameter), jsonParameter("input", "ProjectMarkdown", importInput)];
		var IMPORT_DESCRIPTORS = [sourceMethod("preview", importParameters, importPreview, "expertImports"),
			sourceMethod("confirm", importParameters.concat([jsonParameter("token", "string", vString(64, 64))]), vObject({ path: vString(1, 128) }), "expertImports")];
		var boardId = vString(1, 272);
		var boardSession = jsonParameter("sessionId", "string", sessionIdParameter);
		var boardRow = vObject({ id: vString(1, 64), title: vString(0, 512), status: vString(0, 128), owner: vString(0, 256) });
		var BOARD_DESCRIPTORS = [
			sourceMethod("list", [boardSession], vObject({ boards: vArray(boardId), total: vInt(0) }), "expertBoards"),
			sourceMethod("snapshot", [boardSession, jsonParameter("board", "string", boardId)],
				vObject({ board: boardId, revision: vInt(0), total: vInt(0), tasks: vArray(boardRow) }), "expertBoards"),
		];
		/** Identity records are Host-resolved metadata, never a source-catalog lookup. */
		function identityText(value) {
			if (typeof value !== "string" || value.length === 0) throw new TypeError("expected nonempty identity text");
			return value;
		}
		var identityIdSchema = { parse: identityText };
		var identityEntrySchema = { parse(value) {
			var required = ["parentId", "childId", "source", "file", "name", "title"];
			var optional = ["layer", "path", "callId", "rootCallId", "jobId"];
			if (value === null || typeof value !== "object" || Array.isArray(value)) throw new TypeError("expected identity entry");
			if (Object.keys(value).some(key => !required.includes(key) && !optional.includes(key))) throw new TypeError("unexpected identity field");
			var out = {};
			for (var key of required) {
				if (key === "name" || key === "title") {
					if (value[key] !== null && typeof value[key] !== "string") throw new TypeError("expected nullable identity text");
					out[key] = value[key];
				} else out[key] = identityText(value[key]);
			}
			for (var key of optional) if (value[key] !== undefined) out[key] = identityText(value[key]);
			if (out.parentId === out.childId) throw new TypeError("identity child must differ from parent");
			return out;
		} };
		var identitySnapshotSchema = { parse(value) {
			if (value === null || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(key => key !== "entries")) throw new TypeError("expected identity snapshot");
			return { entries: vArray(identityEntrySchema).parse(value.entries) };
		} };
		function identityMethod(method, parameter, schema, stream) {
			var descriptor = sourceMethod(method, [jsonParameter(parameter, "@deepseek-ai/dsh-session/types#SessionId", identityIdSchema)], schema, "expertIdentity");
			descriptor.result = strictCodec("bailan-expert-orchestrator#ExpertIdentity" + (stream ? "Snapshot" : "Entry|null"), schema);
			descriptor.result.decode = value => schema.parse(value);
			descriptor.cancellation = { parameter: "signal" };
			if (stream) descriptor.mode = "stream";
			return descriptor;
		}
		var IDENTITY_DESCRIPTORS = [identityMethod("watch", "parentSessionId", identitySnapshotSchema, true),
			identityMethod("read", "childSessionId", vNullable(identityEntrySchema), false)];
		var TYPERT_REMOTE = { package: PLUGIN_ID, descriptors: EXPERT_SOURCES_DESCRIPTORS.concat(IMPORT_DESCRIPTORS, BOARD_DESCRIPTORS, IDENTITY_DESCRIPTORS) };
		//#endregion

		//#region 双语词条（zh 为 key 集真相源，en 逐 key 对齐；占位符用平台 {word} 形式）
		var zh = {
			"board.title": "专家项目板",
			"board.choose": "选择项目板",
			"board.none": "此工作区没有项目板。",
			"board.refresh": "刷新项目板",
			"board.loading": "正在读取项目板…",
			"board.error": "无法读取项目板。请检查文件或 Python 环境后刷新。",
			"board.rev": "版本 {revision} · 显示 {shown}/{total} 项任务",
			"board.limit": "显示 {shown}/{total} 块板",
			"board.draft": "草案",
			"board.pending": "等待依赖",
			"board.ready": "待认领",
			"board.running": "执行中",
			"board.done": "已完成",
			"board.failed": "失败",
			"board.rejected": "已否决",
			"board.escalated": "待人工处理",
			"import.title": "导入项目专家或技能",
			"import.hint": "选择本地 Markdown。支持 name、description、title、version、requiresSkills。导入使用当前预设的权限。",
			"import.session": "目标会话",
			"import.choose": "选择已打开的会话",
			"import.kind": "定义类型",
			"import.expert": "专家",
			"import.skill": "技能",
			"import.file": "Markdown 文件",
			"import.preview": "预览导入",
			"import.confirm": "确认写入项目",
			"import.cancel": "取消预览",
			"import.source": "来源文件",
			"import.version": "版本",
			"import.target": "目标路径",
			"import.dependencies": "依赖技能",
			"import.missing": "缺少技能：{names}",
			"import.duplicate": "项目已有同名定义，请更改名称后重新预览。",
			"import.done": "已写入 {path}",
			"import.fail": "无法导入。请检查所选会话、文件和项目的写入权限。",
			"import.invalid": "请检查 Markdown 的 frontmatter，仅使用列出的字段，并将名称写成小写连字符格式。",
			"import.size": "文件须为 UTF-8 Markdown，最多 64 KiB。",
			"import.stale": "工作区或定义已改变，请重新预览。",
			"import.readOnly": "当前会话为只读，无法写入项目。",
			"import.unavailable": "请打开本地项目会话，并确认技能目录可用。",
			"deploy.summary": "设置任务认领方式与专家回执大小。",
			"deploy.claim": "提示级自动认领",
			"deploy.claimHint": "只读派工或明确交给项目经理的纯规划任务遇到任务编号时尝试认领。带任务编号的实施派工始终要求先认领成功。",
			"deploy.size": "回执大小上限（字节）",
			"deploy.sizeHint": "按 UTF-8 字节计算。超限时保存完整回执并返回读取方式。",
			"deploy.invalid": "请输入至少 4096 的整数，或留空以恢复默认值。",
			"deploy.overridden": "已覆盖",
			"deploy.reset": "恢复默认",
			"deploy.unavailable": "宿主暂未提供专家设置。",
			"deploy.readOnly": "当前配置为只读。",
			"deploy.failed": "保存失败。请检查当前值，重新打开页面后再试。",
			"deploy.save": "保存",
			"deploy.saving": "正在保存…",
			"settings.nav": "白岚专家提供 · 专家来源",
			"settings.title": "白岚专家提供 · 专家来源",
			"settings.subtitle": "专家来源管理",
			"settings.desc": "管理专家来源包：启用、下载、更新与删除。",
			"settings.reload": "重新加载",
			"settings.loading": "正在加载来源…",
			"sources.empty": "暂无来源，请在下方添加自定义来源。",
			"sources.builtin": "内置",
			"sources.builtinHint": "内置来源不可停用或删除。",
			"sources.legacyHint": "随包迁移，不可删除。",
			"sources.license": "许可",
			"sources.version": "已装版本",
			"sources.notInstalled": "未安装",
			"sources.toggle": "启用 {name}",
			"sources.enable": "启用",
			"sources.removeToggle": "删除 {name}",
			"sources.downloadGithub": "GitHub 直连下载",
			"sources.downloadCdn": "大陆 CDN 加速",
			"sources.update": "更新",
			"sources.remove": "删除",
			"sources.removeConfirm": "确认删除",
			"sources.removed": "来源已删除。",
			"sources.enabledDone": "来源已启用。",
			"sources.ackTitle": "启用第三方来源「{name}」",
			"sources.ackBody": "第三方来源的 persona 将进入模型上下文。该来源已通过自动扫描，但自动扫描不等于安全审查，请自行确认信任该来源。",
			"sources.ackConfirm": "确认启用",
			"sources.ackCancel": "取消",
			"sources.ackCancelled": "已取消启用，来源保持停用。",
			"sources.disabledDone": "来源已停用。",
			"sources.scanTitle": "安装扫描命中的来源「{name}」",
			"sources.scanBody": "该下载已通过 sha256 验签；内容为第三方 persona，自动扫描非安全审查。命中明细如下，请自行确认是否信任并继续安装。",
			"sources.scanConfirm": "确认安装",
			"sources.scanCancel": "取消",
			"sources.scanCancelled": "已取消，本次下载未安装。",
			"sources.scanFindingsTitle": "扫描命中明细：",
			"sources.scanMore": "…另有 {count} 项命中未列出",
			"sources.scanHits": "扫描命中：{count} 项",
			"sources.skippedSymlinks": "已跳过符号链接：{count} 项",
			"sources.downloadStarted": "下载已开始，状态见来源行。",
			"sources.updateStarted": "更新已开始，状态见来源行。",
			"rec.title": "推荐配置",
			"rec.desc": "一键下载并启用推荐来源，并停用其余非内置来源；bundled-core 内置来源不受影响。",
			"rec.apply": "应用推荐配置",
			"rec.applying": "正在应用推荐配置…",
			"rec.previewTitle": "应用推荐配置（预览）",
			"rec.willDownload": "将下载并启用：",
			"rec.willEnableOnly": "将启用（已下载）：",
			"rec.willDisable": "将停用其余非内置、非推荐来源：",
			"rec.noChanges": "当前配置已符合推荐，无需变更。",
			"rec.noteLabel": "说明：",
			"rec.scanHint": "下载已过 sha256 验签；内容为第三方 persona，自动扫描非安全审查。若下载命中扫描规则将按本次确认继续，明细保留在来源行供查看。",
			"rec.confirm": "确认执行",
			"rec.cancel": "取消",
			"rec.done": "推荐配置已应用。",
			"rec.doneScan": "推荐配置已应用（{count} 项下载携带扫描命中，明细见来源行）。",
			"rec.recommended": "推荐",
			"dedup.title": "跨源去重",
			"dedup.desc": "同一专家在多个来源重复时仅代表来源生效；非代表成员灰显（shadowed），可手动指定代表或恢复默认规则。",
			"dedup.rule.agency-path-pair": "中英对照",
			"dedup.rule.name-match": "同名",
			"dedup.rule.mixed": "中英对照 + 同名",
			"dedup.representative": "当前代表",
			"dedup.shadowed": "已遮蔽",
			"dedup.setChoice": "设为代表",
			"dedup.clearChoice": "恢复默认",
			"dedup.done": "代表来源已更新。",
			"dedup.cleared": "已恢复默认代表规则。",
			"status.idle": "空闲",
			"status.downloading": "下载中…",
			"status.verifyFailed": "验签失败",
			"status.scanRejected": "安全扫描拒绝",
			"status.error": "出错",
			"status.ok": "正常",
			"conflicts.title": "跨源重名专家",
			"conflicts.desc": "以下专家名称在多个来源中同时存在，调用时需指定来源：",
			"conflicts.item": "{expert}：{sources}",
			"mirrors.title": "镜像前缀",
			"mirrors.desc": "GitHub 直连优先，失败后按序回退的镜像前缀（下载后 sha256 验签），每行一个；清空保存即恢复默认（ghproxy 类）。",
			"mirrors.save": "保存镜像前缀",
			"mirrors.saved": "镜像前缀已保存。",
			"mirrors.default": "默认：{list}",
			"mirrors.invalid": "镜像前缀需以 http:// 或 https:// 开头。",
			"add.title": "添加自定义来源",
			"add.placeholder": "GitHub 仓库 URL（https://github.com/owner/repo）或本地路径",
			"add.submit": "添加",
			"add.success": "来源已添加，请下载后使用。",
			"add.invalid": "请输入 GitHub 仓库 URL 或本地路径。",
			"custom.title": "自定义专家",
			"custom.empty": "暂无自定义专家。",
			"custom.desc": "自定义专家进入合并花名册（可与来源专家重名，由去重引擎归组）。启停在此管理；来源专家的启停在对应来源行。",
			"custom.quota": "{count} / {max}",
			"custom.new": "新建自定义专家",
			"custom.copy": "从来源专家复制为自定义",
			"custom.copyPick": "选择来源专家：",
			"custom.copyFrom": "复制自：{origin}",
			"custom.copyLoading": "正在读取来源专家正文并预填…",
			"custom.copyFailed": "正文读取失败，请手动粘贴提示词。",
			"custom.edit": "编辑",
			"custom.delete": "删除",
			"custom.deleteConfirm": "确认删除",
			"custom.deleteSoftHint": "删除为软删除：记录保留在 custom-experts.json，可用相同 slug 重建恢复。",
			"custom.deleted": "自定义专家已删除。",
			"custom.saved": "自定义专家已保存。",
			"custom.toggled": "启用状态已更新。",
			"custom.done": "操作已完成。",
			"custom.form.name": "名称",
			"custom.form.description": "描述",
			"custom.form.prompt": "提示词（prompt）",
			"custom.form.division": "分区（可选）",
			"custom.form.emoji": "图标 emoji（可选）",
			"custom.form.slug": "slug（只读）",
			"custom.form.enabled": "启用",
			"custom.form.submit": "保存",
			"custom.form.cancel": "取消",
			"custom.limitReached": "自定义专家数量已达上限（{max}），删除后可新建。",
			"custom.disabledBadge": "已停用",
			"custom.badge": "自定义",
			"custom.manageHint": "在自定义专家区管理",
			"custom.promptLength": "提示词 {count} 字",
			"custom.err.invalid": "输入不合法：请检查名称（1-40）、描述（1-160）、提示词（1-20000）与分区、emoji 格式。",
			"custom.err.duplicate": "同名自定义专家已存在（活跃列表内不可重名；与来源专家重名允许，会由去重引擎归组）。",
			"custom.err.limit": "自定义专家数量已达上限（200）。",
			"custom.err.readonly": "内置与来源专家只读：请在对应来源行管理。",
			"custom.err.conflict": "状态冲突：快照已过期，请刷新后重试。",
			"custom.err.missing": "目标专家不存在（可能已被删除）。",
			"files.toggle": "专家文件",
			"files.empty": "该来源暂无文件清单。",
			"conflicts.classes": "冲突三分类：resolved-by-dedup（去重已消解）与 basename-only（仅同名文件）不报警，此处仅列 unresolved（未消解歧义）项。",
			"composer.chip": "专家",
			"composer.chipCount": "{count} 位专家",
			"composer.chipAria": "本会话专家：{name}",
			"composer.chipAriaNone": "为本会话指定专家或团队",
			"composer.title": "本会话专家",
			"composer.tab.experts": "专家",
			"composer.tab.teams": "团队",
			"composer.close": "关闭",
			"composer.clear": "清除",
			"composer.loading": "正在加载…",
			"composer.retry": "重试",
			"composer.status.none": "未指定。选定专家或团队后，本会话的任务会直接交给他们处理，不用每次都说“召唤某专家”。",
			"composer.status.team": "本会话交给团队「{name}」（{count} 位）处理。",
			"composer.status.experts": "本会话交给 {count} 位专家处理。",
			"composer.status.unavailable": "其中 {count} 位当前不可用（来源已停用或专家已移除），不会被召唤。",
			"composer.search": "搜索专家（名称、简介、来源）",
			"composer.empty": "暂无可用专家。请先在 设置 → 白岚专家提供 · 专家来源 里启用来源。",
			"composer.noMatch": "没有匹配的专家。",
			"composer.more": "仅显示前 {count} 位，请输入关键词缩小范围。",
			"composer.limit": "最多同时指定 {max} 位专家。",
			"composer.selected": "已选 {count} / {max}",
			"composer.saveAsTeam": "存为团队",
			"composer.source.core": "内置",
			"composer.source.custom": "自定义",
			"composer.unavailable": "不可用",
			"composer.team.empty": "还没有团队。把常用的专家组合存成团队，以后一次选中。",
			"composer.team.new": "新建团队",
			"composer.team.edit": "编辑",
			"composer.team.delete": "删除",
			"composer.team.deleteConfirm": "确认删除",
			"composer.team.members": "{count} 位：{names}",
			"composer.team.use": "本会话使用团队 {name}",
			"composer.team.limit": "团队数量已达上限（{max} 个）。",
			"composer.editor.titleNew": "新建团队",
			"composer.editor.titleEdit": "编辑团队",
			"composer.editor.name": "团队名称",
			"composer.editor.namePlaceholder": "例如：代码审查小队",
			"composer.editor.description": "团队说明（可选）",
			"composer.editor.descriptionPlaceholder": "团队目标、分工或交付要求；会连同成员名单一起告知模型。",
			"composer.editor.members": "成员（{count} / {max}）",
			"composer.editor.membersEmpty": "在下方勾选要加入团队的专家。",
			"composer.editor.remove": "移出 {name}",
			"composer.editor.save": "保存",
			"composer.editor.cancel": "取消",
			"composer.editor.needName": "请填写团队名称。",
			"composer.editor.needMembers": "请至少选择 1 位成员。",
			"composer.err.invalid": "输入不合法：请检查团队名称（1-40 字）、说明（500 字以内）与成员（1-8 位可用专家）。",
			"composer.err.duplicate": "团队名称已被使用，请换一个名称。",
			"composer.err.limit": "团队数量已达上限。",
			"composer.err.conflict": "团队已在其他窗口被修改，已刷新，请重试。",
			"composer.err.missing": "团队不存在或已被删除。",
		};
		var en = {
			"board.title": "Expert project boards",
			"board.choose": "Select a project board",
			"board.none": "This workspace has no project boards.",
			"board.refresh": "Refresh project boards",
			"board.loading": "Reading project boards…",
			"board.error": "Could not read the project board. Check the files and Python installation, then refresh.",
			"board.rev": "Revision {revision} · Showing {shown} of {total} tasks",
			"board.limit": "Showing {shown} of {total} boards",
			"board.draft": "Draft",
			"board.pending": "Waiting for dependencies",
			"board.ready": "Ready",
			"board.running": "Running",
			"board.done": "Completed",
			"board.failed": "Failed",
			"board.rejected": "Rejected",
			"board.escalated": "Requires attention",
			"import.title": "Import a project expert or skill",
			"import.hint": "Choose a local Markdown file with name and description. Optional fields are title, version and requiresSkills. The current preset supplies permissions.",
			"import.session": "Destination session",
			"import.choose": "Choose an open session",
			"import.kind": "Definition type",
			"import.expert": "Expert",
			"import.skill": "Skill",
			"import.file": "Markdown file",
			"import.preview": "Preview import",
			"import.confirm": "Import into project",
			"import.cancel": "Cancel preview",
			"import.source": "Source file",
			"import.version": "Version",
			"import.target": "Destination",
			"import.dependencies": "Required skills",
			"import.missing": "Missing skills: {names}",
			"import.duplicate": "This name is already in use. Choose another name and preview again.",
			"import.done": "Imported {path}",
			"import.fail": "Could not import. Check the selected session, file and workspace write access.",
			"import.invalid": "Check the Markdown frontmatter. Use the supported fields and a lowercase kebab-case name.",
			"import.size": "Choose a UTF-8 Markdown file of 64 KiB or less.",
			"import.stale": "The workspace or definition changed. Preview the file again.",
			"import.readOnly": "This session has read-only workspace access.",
			"import.unavailable": "Open a local project session with an available skill catalog.",
			"deploy.summary": "Set task claiming and the maximum size of expert receipts.",
			"deploy.claim": "Advisory auto-claim",
			"deploy.claimHint": "Try to claim referenced tasks on read-only dispatches or when a project manager is explicitly asked to plan only. Implementation work with a task ID always requires a successful claim.",
			"deploy.size": "Receipt size limit (bytes)",
			"deploy.sizeHint": "Measured in UTF-8 bytes. Larger receipts are saved in full with retrieval instructions.",
			"deploy.invalid": "Enter a whole number of at least 4096, or leave it blank to restore the default.",
			"deploy.overridden": "Overridden",
			"deploy.reset": "Restore default",
			"deploy.unavailable": "The host is not serving expert settings.",
			"deploy.readOnly": "This configuration is read-only.",
			"deploy.failed": "Could not save. Reopen the page to review the current values and try again.",
			"deploy.save": "Save",
			"deploy.saving": "Saving…",
			"settings.nav": "白岚专家提供 · 专家来源",
			"settings.title": "白岚专家提供 · 专家来源",
			"settings.subtitle": "Expert source management",
			"settings.desc": "Manage expert source packages: enable, download, update and remove.",
			"settings.reload": "Reload",
			"settings.loading": "Loading sources…",
			"sources.empty": "No sources yet. Add a custom source below.",
			"sources.builtin": "Built-in",
			"sources.builtinHint": "The built-in source cannot be disabled or removed.",
			"sources.legacyHint": "Migrated with the package; cannot be removed.",
			"sources.license": "License",
			"sources.version": "Installed version",
			"sources.notInstalled": "Not installed",
			"sources.toggle": "Enable {name}",
			"sources.enable": "Enable",
			"sources.removeToggle": "Remove {name}",
			"sources.downloadGithub": "Download via GitHub",
			"sources.downloadCdn": "Mainland CDN",
			"sources.update": "Update",
			"sources.remove": "Remove",
			"sources.removeConfirm": "Confirm remove",
			"sources.removed": "Source removed.",
			"sources.enabledDone": "Source enabled.",
			"sources.ackTitle": "Enable third-party source \"{name}\"",
			"sources.ackBody": "Personas from this third-party source will enter the model context. It has passed the automated scan, but an automated scan is not a security review — confirm that you trust this source.",
			"sources.ackConfirm": "Enable anyway",
			"sources.ackCancel": "Cancel",
			"sources.ackCancelled": "Enable cancelled; the source stays disabled.",
			"sources.disabledDone": "Source disabled.",
			"sources.scanTitle": "Install source \"{name}\" with scan hits",
			"sources.scanBody": "The download passed sha256 verification; the content is third-party personas. The automated scan is not a security review. Hit details are listed below — confirm that you trust it before installing.",
			"sources.scanConfirm": "Install anyway",
			"sources.scanCancel": "Cancel",
			"sources.scanCancelled": "Cancelled; this download was not installed.",
			"sources.scanFindingsTitle": "Scan hit details:",
			"sources.scanMore": "…{count} more hits not listed",
			"sources.scanHits": "Scan hits: {count}",
			"sources.skippedSymlinks": "Skipped symlinks: {count}",
			"sources.downloadStarted": "Download started; see the row status.",
			"sources.updateStarted": "Update started; see the row status.",
			"rec.title": "Recommended setup",
			"rec.desc": "Download and enable the recommended sources in one click and disable the other non-built-in ones; the built-in bundled-core source is untouched.",
			"rec.apply": "Apply recommended setup",
			"rec.applying": "Applying the recommended setup…",
			"rec.previewTitle": "Apply recommended setup (preview)",
			"rec.willDownload": "Will download and enable:",
			"rec.willEnableOnly": "Will enable (already downloaded):",
			"rec.willDisable": "Will disable the other non-built-in, non-recommended sources:",
			"rec.noChanges": "The current setup already matches the recommendation; nothing to change.",
			"rec.noteLabel": "Note:",
			"rec.scanHint": "Downloads passed sha256 verification; the content is third-party personas and an automated scan is not a security review. Downloads that trip scan rules continue as confirmed here, and their details stay visible on the source rows.",
			"rec.confirm": "Apply now",
			"rec.cancel": "Cancel",
			"rec.done": "Recommended setup applied.",
			"rec.doneScan": "Recommended setup applied ({count} downloads carried scan hits; see the source rows).",
			"rec.recommended": "Recommended",
			"dedup.title": "Cross-source dedup",
			"dedup.desc": "When the same expert exists in several sources only the representative takes effect; non-representative members are shadowed. Pick a representative manually or restore the default rule.",
			"dedup.rule.agency-path-pair": "EN↔ZH pair",
			"dedup.rule.name-match": "Same name",
			"dedup.rule.mixed": "EN↔ZH pair + same name",
			"dedup.representative": "Current representative",
			"dedup.shadowed": "Shadowed",
			"dedup.setChoice": "Set as representative",
			"dedup.clearChoice": "Restore default",
			"dedup.done": "Representative source updated.",
			"dedup.cleared": "Default representative rule restored.",
			"status.idle": "Idle",
			"status.downloading": "Downloading…",
			"status.verifyFailed": "Verification failed",
			"status.scanRejected": "Rejected by security scan",
			"status.error": "Error",
			"status.ok": "OK",
			"conflicts.title": "Duplicate experts across sources",
			"conflicts.desc": "These expert names exist in multiple sources; specify the source when summoning:",
			"conflicts.item": "{expert}: {sources}",
			"mirrors.title": "Mirror prefixes",
			"mirrors.desc": "Mirror prefixes tried in order after the GitHub direct fetch fails (downloads are sha256-verified), one per line; save empty to restore defaults (ghproxy-style).",
			"mirrors.save": "Save mirror prefixes",
			"mirrors.saved": "Mirror prefixes saved.",
			"mirrors.default": "Default: {list}",
			"mirrors.invalid": "Mirror prefixes must start with http:// or https://.",
			"add.title": "Add a custom source",
			"add.placeholder": "GitHub repository URL (https://github.com/owner/repo) or local path",
			"add.submit": "Add",
			"add.success": "Source added. Download it to make it available.",
			"add.invalid": "Enter a GitHub repository URL or a local path.",
			"custom.title": "Custom experts",
			"custom.empty": "No custom experts yet.",
			"custom.desc": "Custom experts join the merged roster (same-name as source experts is allowed; the dedup engine groups them). Enable them here; per-expert toggles for source experts live on their source rows.",
			"custom.quota": "{count} / {max}",
			"custom.new": "New custom expert",
			"custom.copy": "Copy from a source expert",
			"custom.copyPick": "Pick a source expert:",
			"custom.copyFrom": "Copied from: {origin}",
			"custom.copyLoading": "Fetching the source expert prompt and prefilling…",
			"custom.copyFailed": "Failed to read the prompt; paste it manually.",
			"custom.edit": "Edit",
			"custom.delete": "Delete",
			"custom.deleteConfirm": "Confirm delete",
			"custom.deleteSoftHint": "Deletion is soft: the record stays in custom-experts.json and can be restored by re-creating with the same slug.",
			"custom.deleted": "Custom expert deleted.",
			"custom.saved": "Custom expert saved.",
			"custom.toggled": "Enabled state updated.",
			"custom.done": "Done.",
			"custom.form.name": "Name",
			"custom.form.description": "Description",
			"custom.form.prompt": "Prompt",
			"custom.form.division": "Division (optional)",
			"custom.form.emoji": "Emoji icon (optional)",
			"custom.form.slug": "slug (read-only)",
			"custom.form.enabled": "Enabled",
			"custom.form.submit": "Save",
			"custom.form.cancel": "Cancel",
			"custom.limitReached": "Custom expert limit reached ({max}); delete one to create more.",
			"custom.disabledBadge": "Disabled",
			"custom.badge": "Custom",
			"custom.manageHint": "Manage in the custom experts section",
			"custom.promptLength": "Prompt {count} chars",
			"custom.err.invalid": "Invalid input: check name (1-40), description (1-160), prompt (1-20000) and division/emoji formats.",
			"custom.err.duplicate": "A custom expert with the same name already exists (no duplicates among active customs; same-name with source experts is allowed and grouped by dedup).",
			"custom.err.limit": "Custom expert limit reached (200).",
			"custom.err.readonly": "Built-in and source experts are read-only: manage them on their source rows.",
			"custom.err.conflict": "State conflict: the snapshot expired, please reload and retry.",
			"custom.err.missing": "Target expert not found (it may have been deleted).",
			"files.toggle": "Expert files",
			"files.empty": "No file listing for this source.",
			"conflicts.classes": "Conflict classes: resolved-by-dedup (already grouped) and basename-only (same filename only) never alarm; only unresolved ambiguities are listed here.",
			"composer.chip": "Experts",
			"composer.chipCount": "{count} experts",
			"composer.chipAria": "Experts for this session: {name}",
			"composer.chipAriaNone": "Assign experts or a team to this session",
			"composer.title": "Experts for this session",
			"composer.tab.experts": "Experts",
			"composer.tab.teams": "Teams",
			"composer.close": "Close",
			"composer.clear": "Clear",
			"composer.loading": "Loading…",
			"composer.retry": "Retry",
			"composer.status.none": "None assigned. Pick experts or a team and this session hands its tasks to them, without asking for an expert in every message.",
			"composer.status.team": "This session hands tasks to team \"{name}\" ({count} experts).",
			"composer.status.experts": "This session hands tasks to {count} experts.",
			"composer.status.unavailable": "{count} of them are unavailable (source disabled or expert removed) and will not be summoned.",
			"composer.search": "Search experts (name, summary, source)",
			"composer.empty": "No experts available. Enable a source in Settings → 白岚专家提供 · 专家来源 first.",
			"composer.noMatch": "No matching experts.",
			"composer.more": "Showing the first {count}; type to narrow the list.",
			"composer.limit": "At most {max} experts can be assigned at once.",
			"composer.selected": "{count} / {max} selected",
			"composer.saveAsTeam": "Save as team",
			"composer.source.core": "Built-in",
			"composer.source.custom": "Custom",
			"composer.unavailable": "Unavailable",
			"composer.team.empty": "No teams yet. Save a group of experts you use together and pick it in one step later.",
			"composer.team.new": "New team",
			"composer.team.edit": "Edit",
			"composer.team.delete": "Delete",
			"composer.team.deleteConfirm": "Confirm delete",
			"composer.team.members": "{count}: {names}",
			"composer.team.use": "Use team {name} for this session",
			"composer.team.limit": "The limit of {max} teams has been reached.",
			"composer.editor.titleNew": "New team",
			"composer.editor.titleEdit": "Edit team",
			"composer.editor.name": "Team name",
			"composer.editor.namePlaceholder": "For example: Code review squad",
			"composer.editor.description": "Team notes (optional)",
			"composer.editor.descriptionPlaceholder": "Goals, division of work or delivery requirements; sent to the model with the member list.",
			"composer.editor.members": "Members ({count} / {max})",
			"composer.editor.membersEmpty": "Tick the experts to add to the team below.",
			"composer.editor.remove": "Remove {name}",
			"composer.editor.save": "Save",
			"composer.editor.cancel": "Cancel",
			"composer.editor.needName": "Enter a team name.",
			"composer.editor.needMembers": "Select at least 1 member.",
			"composer.err.invalid": "Invalid input: check the team name (1-40 chars), notes (up to 500 chars) and members (1-8 available experts).",
			"composer.err.duplicate": "This team name is already in use. Choose another name.",
			"composer.err.limit": "The team limit has been reached.",
			"composer.err.conflict": "Teams were changed in another window. The list was refreshed; try again.",
			"composer.err.missing": "The team does not exist or was deleted.",
		};
		/** 双语 key 集一致性自检：缺漏仅告警不致崩溃，交付前以脚本核验为全。 */
		function assertSameKeys(a, b) {
			var missing = Object.keys(a).filter((key) => !(key in b));
			var extra = Object.keys(b).filter((key) => !(key in a));
			if (missing.length > 0 || extra.length > 0) {
				console.warn("[dsh-expert-orchestrator] 双语词条 key 不齐 zh缺:" + missing.join(",") + " en缺:" + extra.join(","));
			}
		}
		assertSameKeys(zh, en);
		//#endregion

		//#region 面板样式（一次注入，随插件卸载移除；类名前缀 eso-）
		var CSS = [
			".bailan-delegation-identity{display:inline-flex;flex-wrap:wrap;gap:2px 8px;min-width:0;max-width:100%;color:var(--dsw-alias-label-secondary);font-size:11px;line-height:1.4;overflow-wrap:anywhere;white-space:normal}.bailan-delegation-expert{min-width:0;max-width:100%}",
			".eso-board select{display:block;max-width:100%;margin-block:6px}.eso-board ul{padding-inline-start:1.25em;overflow-wrap:anywhere}",
			".eso-import{display:grid;gap:8px;justify-items:start}.eso-import input,.eso-section select{max-width:100%}.eso-import-review{max-width:100%;overflow-wrap:anywhere}.eso-import-review pre{max-height:16rem;overflow:auto;white-space:pre-wrap}.eso-import-review dd{margin-inline-start:1em}",
			".eso-config-claim{display:grid;gap:6px;margin-block-end:22px}",
			".eso-config-line{display:flex;align-items:center;flex-wrap:wrap;gap:8px;font-size:14px;font-weight:500}",
			".eso-config-hint{margin:0;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.5}",
			".eso-panel{box-sizing:border-box;width:100%;max-width:100%;min-width:0;display:flex;flex-direction:column;gap:16px;font-size:14px;line-height:1.5;overflow-wrap:anywhere}",
			".eso-title{font-size:16px;font-weight:600;margin:0}",
			".eso-desc{opacity:.72;margin:4px 0 0}",
			".eso-toolbar{display:flex;flex-wrap:wrap;align-items:center;gap:8px}",
			".eso-spacer{flex:1}",
			".eso-error{border:1px solid #e5484d;background:rgba(229,72,77,.08);color:#e5484d;border-radius:8px;padding:8px 12px}",
			".eso-alert[role=alert]{white-space:pre-wrap}",
			".eso-notice{opacity:.85;min-height:1em}",
			".eso-conflicts{border:1px solid rgba(229,72,77,.45);border-radius:8px;padding:8px 12px}",
			".eso-conflicts-title{font-weight:600;color:#e5484d;margin:0 0 4px}",
			".eso-conflicts ul{margin:4px 0 0;padding-left:18px}",
			".eso-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}",
			".eso-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;border:1px solid rgba(128,128,128,.25);border-radius:8px;padding:10px 12px}",
			".eso-row-main{display:flex;flex-wrap:wrap;gap:8px;align-items:baseline;min-width:0;flex:2 1 260px}",
			".eso-name{font-weight:600}",
			".eso-badge{font-size:11px;border:1px solid rgba(128,128,128,.4);border-radius:999px;padding:0 8px;opacity:.8}",
			".eso-link{color:inherit;text-decoration:underline;text-underline-offset:2px;opacity:.85}",
			".eso-meta{opacity:.72;font-size:12px}",
			".eso-status{font-size:12px;min-width:0;flex:1}.eso-row>.eso-status{flex:1 1 140px}",
			".eso-status.red{color:#e5484d;font-weight:600}",
			".eso-status-detail{display:block;opacity:.8}",
			".eso-actions{display:flex;flex-wrap:wrap;gap:6px;align-items:center;min-width:0;max-width:100%}",
			".eso-btn{cursor:pointer;border:1px solid rgba(128,128,128,.4);border-radius:6px;background:transparent;color:inherit;padding:4px 10px}",
			".eso-btn:hover:not(:disabled){border-color:currentColor}",
			".eso-btn:disabled{opacity:.45;cursor:not-allowed}",
			".eso-btn.danger{border-color:#e5484d;color:#e5484d}",
			".eso-toggle{display:inline-flex;align-items:center;gap:4px}",
			".eso-section{display:flex;flex-direction:column;gap:6px;border-top:1px solid rgba(128,128,128,.2);padding-top:12px}",
			".eso-section-title{font-weight:600;margin:0}",
			".eso-subtitle{opacity:.72;font-size:12px;font-weight:400;margin-left:8px}",
			".eso-badge.rec,.eso-badge.rep{border-color:currentColor;opacity:1;font-weight:600}",
			".eso-dedup{border:1px solid rgba(128,128,128,.25);border-radius:8px;padding:8px 12px;display:flex;flex-direction:column;gap:6px}",
			".eso-dedup-head{display:flex;flex-wrap:wrap;gap:8px;align-items:center}",
			".eso-dedup-member{display:flex;flex-wrap:wrap;gap:8px;align-items:center}",
			".eso-dedup-member.shadowed{opacity:.55}",
			".eso-dedup-file{opacity:.72;font-size:12px;word-break:break-all}",
			".eso-hint{opacity:.72;font-size:12px;margin:0}",
			".eso-textarea,.eso-input{width:100%;box-sizing:border-box;border:1px solid rgba(128,128,128,.4);border-radius:6px;background:transparent;color:inherit;padding:6px 8px;font:inherit}",
			".eso-textarea{min-height:72px;resize:vertical}",
			".eso-add{display:flex;gap:8px}",
			".eso-modal-overlay{position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.5);padding:16px}",
			".eso-modal{max-width:440px;width:100%;border:1px solid rgba(128,128,128,.4);border-radius:10px;padding:16px;box-shadow:0 12px 40px rgba(0,0,0,.35);background:#fff;color:#1f2328;background:Canvas;color:CanvasText}",
			".eso-modal-title{font-size:15px;font-weight:600;margin:0 0 8px}",
			".eso-modal-body{margin:0 0 14px}",
			".eso-modal-actions{display:flex;justify-content:flex-end;gap:8px}",
			".eso-modal-list{max-height:180px;overflow:auto;margin:0 0 14px;padding-left:18px;font-size:12px;word-break:break-all}",
			".eso-form{display:flex;flex-direction:column;gap:8px}",
			".eso-form-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}",
			".eso-form-label{font-size:12px;opacity:.8;min-width:140px}",
			".eso-custom-actions{display:flex;flex-direction:column;align-items:flex-start;gap:8px;min-width:0}",
			".eso-custom-actions .eso-btn{min-width:0;max-width:100%;white-space:normal;overflow-wrap:anywhere}",
			".eso-custom-copy{display:flex;flex-wrap:wrap;align-items:flex-end;gap:8px;width:100%;min-width:0}",
			".eso-custom-source{display:flex;flex-direction:column;gap:4px;flex:1 1 24ch;min-width:0}",
			".eso-custom-source-label{font-size:12px;opacity:.8;overflow-wrap:anywhere}",
			".eso-custom-source-anchor{display:flex;width:100%;min-width:0}",
			".eso-custom-source-trigger{display:flex;align-items:center;gap:8px;min-width:0;text-align:left;cursor:pointer}",
			".eso-custom-source-trigger:disabled{opacity:.45;cursor:not-allowed}",
			".eso-custom-source-trigger svg{flex:none}",
			".eso-custom-source-value{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
			".eso-custom-source-menu{max-width:min(360px,calc(100vw - 24px))}",
			".eso-custom-source-menu [role=menuitem]>span{white-space:normal;overflow-wrap:anywhere}",
			".eso-files{box-sizing:border-box;flex:1 1 100%;width:100%;min-width:0;list-style:none;margin:4px 0 0;padding:0 0 0 14px;display:flex;flex-direction:column;gap:4px;border-left:2px solid rgba(128,128,128,.2)}",
			".eso-file-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;border-top:1px dashed rgba(128,128,128,.2);padding:4px 0}",
			".eso-file-row.disabled{opacity:.5}",
			// ── 输入框专家选择器：芯片与宿主权限/模型芯片同一套尺寸与令牌（令牌缺失时退回中性色）──
			".eso-chip{display:inline-flex;align-items:center;gap:4px;min-width:0;max-width:200px;height:28px;padding:0 4px 0 8px;border:none;border-radius:var(--dsw-radius-sm,8px);outline:none;background:transparent;color:var(--dsw-alias-label-secondary,inherit);font:inherit;font-size:13px;line-height:20px;font-weight:500;cursor:pointer}",
			".eso-chip:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.14))}",
			".eso-chip:focus-visible{box-shadow:0 0 0 2px var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#4d6bfe))}",
			".eso-chip.active{color:var(--dsw-alias-state-business-primary,#4d6bfe)}",
			".eso-chip-icon,.eso-chip-chevron{display:inline-flex;flex:0 0 auto}",
			".eso-chip-label{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
			".eso-chip-chevron{color:var(--dsw-alias-label-caption,currentColor);transition:transform 120ms ease}",
			".eso-chip-chevron.open{transform:rotate(180deg)}",
			// 窄输入框：与权限芯片同一断点收成图标（容器是宿主输入框工具行）。
			"@container (max-width: 460px){.eso-chip .eso-chip-label{display:none}}",
			".eso-pop{position:fixed;z-index:1100;box-sizing:border-box;display:flex;flex-direction:column;overflow:hidden;border:0;border-radius:var(--dsw-radius-lg,16px);background:var(--dsw-specific-menu,Canvas);backdrop-filter:var(--dsw-menu-backdrop-filter,none);--dsw-elevation-stroke-color:var(--dsw-alias-border-l2,rgba(128,128,128,.35));box-shadow:var(--dsw-elevation-prominent,0 0 0 .5px rgba(128,128,128,.4),0 12px 40px rgba(0,0,0,.25));color:var(--dsw-alias-label-primary,CanvasText);font-size:13px;line-height:20px;--dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2);--dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2)}",
			".eso-pop-head{display:flex;align-items:center;gap:6px;flex:none;padding:10px 10px 8px}",
			".eso-pop-title{flex:1;min-width:0;margin:0;font-size:13px;line-height:20px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
			".eso-pop-status{flex:none;margin:0;padding:0 14px 8px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary,inherit)}",
			// 团队编辑器：表单与名单同处一个滚动区（名单不再自带滚动），搜索框吸顶。
			".eso-pop-scroll{flex:1;min-height:0;overflow-y:auto}",
			".eso-pop-scroll .eso-pop-body{flex:none;min-height:0;overflow:visible}",
			".eso-pop-scroll .eso-pop-search{position:sticky;top:0;z-index:1;background:var(--dsw-alias-bg-layer-1,Canvas)}",
			".eso-pop-error{flex:none;margin:0 10px 6px;padding:6px 8px;border-radius:var(--dsw-radius-sm,8px);font-size:12px;line-height:18px;color:var(--dsw-alias-state-error-primary,#e5484d);background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#e5484d) 10%,transparent);white-space:pre-wrap;overflow-wrap:anywhere}",
			".eso-icon-btn{display:inline-flex;align-items:center;justify-content:center;flex:none;width:24px;height:24px;padding:0;border:none;border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-tertiary,inherit);cursor:pointer}",
			".eso-icon-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.14));color:var(--dsw-alias-label-primary,inherit)}",
			".eso-icon-btn:disabled{opacity:.4;cursor:not-allowed}",
			".eso-tabs{display:flex;gap:4px;flex:1;min-width:0;padding:2px;border-radius:var(--dsw-radius-sm,8px);background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.12))}",
			".eso-tab{flex:1;height:26px;padding:0 8px;border:none;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary,inherit);font:inherit;font-size:13px;line-height:20px;font-weight:500;cursor:pointer}",
			".eso-tab[aria-selected=true]{background:var(--dsw-alias-bg-layer-1,Canvas);color:var(--dsw-alias-label-primary,inherit);box-shadow:0 0 0 .5px var(--dsw-alias-border-l2,rgba(128,128,128,.35))}",
			".eso-members{display:flex;flex-wrap:wrap;gap:4px;flex:none;margin:0 10px 8px;max-height:52px;overflow-y:auto}",
			".eso-pop-scroll .eso-members{max-height:none;overflow:visible}",
			".eso-member{display:inline-flex;align-items:center;gap:2px;max-width:100%;height:24px;padding:0 2px 0 8px;border-radius:999px;background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.14));font-size:12px;line-height:18px}",
			".eso-member.off{color:var(--dsw-alias-label-tertiary,inherit);text-decoration:line-through}",
			".eso-member-label{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
			".eso-member .eso-icon-btn{width:20px;height:20px;border-radius:999px}",
			".eso-pop-search{display:flex;align-items:center;gap:6px;flex:none;height:30px;margin:0 10px 6px;padding:0 8px;border:.5px solid var(--dsw-alias-border-l4,rgba(128,128,128,.4));border-radius:var(--dsw-radius-sm,8px);background:var(--dsw-alias-bg-layer-1,transparent);color:var(--dsw-alias-label-tertiary,inherit)}",
			".eso-pop-search:focus-within{border-color:var(--dsw-alias-state-business-primary,#4d6bfe)}",
			".eso-pop-search input{flex:1;min-width:0;padding:0;border:none;outline:none;background:transparent;color:var(--dsw-alias-label-primary,inherit);font:inherit;font-size:13px;line-height:20px}",
			".eso-pop-search input::placeholder,.eso-pop-input::placeholder{color:var(--dsw-alias-label-dimmed,rgba(128,128,128,.7))}",
			".eso-pop-body{flex:1;min-height:72px;overflow-y:auto;padding:0 4px 4px}",
			".eso-pop-group{padding:6px 10px 2px;font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary,inherit)}",
			".eso-pop-empty{margin:0;padding:18px 14px;font-size:12px;line-height:18px;text-align:center;color:var(--dsw-alias-label-tertiary,inherit)}",
			".eso-opt{display:flex;align-items:center;gap:8px;box-sizing:border-box;width:100%;min-height:32px;padding:5px 10px;border:none;border-radius:var(--dsw-radius-md,12px);background:transparent;color:inherit;font:inherit;font-size:13px;line-height:20px;text-align:left;cursor:pointer}",
			".eso-opt:hover:not(:disabled),.eso-opt:focus-visible:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.14));outline:none}",
			".eso-opt:disabled{opacity:.45;cursor:not-allowed}",
			".eso-opt-box{display:inline-flex;align-items:center;justify-content:center;flex:none;box-sizing:border-box;width:16px;height:16px;border:1px solid var(--dsw-alias-border-l4,rgba(128,128,128,.6));border-radius:4px;color:#fff}",
			".eso-opt-box.round{border-radius:999px}",
			".eso-opt.checked .eso-opt-box{border-color:transparent;background:var(--dsw-alias-state-business-primary,#4d6bfe)}",
			".eso-opt-box svg{width:12px;height:12px}",
			".eso-opt-label{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
			".eso-opt-sub{flex:1 1 0;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;color:var(--dsw-alias-label-tertiary,inherit)}",
			".eso-team{display:flex;align-items:center;gap:2px;border-radius:var(--dsw-radius-md,12px)}",
			".eso-team:hover,.eso-team:focus-within{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.14))}",
			".eso-team .eso-opt{flex:1;min-width:0;align-items:flex-start;background:transparent}",
			".eso-team .eso-opt-box{margin-top:2px}",
			".eso-team-text{display:flex;flex-direction:column;flex:1;min-width:0}",
			".eso-team-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500}",
			".eso-team-meta{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary,inherit)}",
			".eso-team-actions{display:flex;align-items:center;gap:2px;flex:none;padding-right:6px}",
			".eso-pop-foot{display:flex;align-items:center;gap:6px;flex:none;padding:8px 10px;border-top:.5px solid var(--dsw-alias-border-l2,rgba(128,128,128,.25))}",
			".eso-pop-count{flex:1;min-width:0;padding-left:4px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary,inherit)}",
			".eso-pop-btn{display:inline-flex;align-items:center;justify-content:center;gap:4px;flex:none;box-sizing:border-box;height:28px;padding:0 10px;border:.5px solid var(--dsw-alias-border-l3,rgba(128,128,128,.4));border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-primary,inherit);font:inherit;font-size:12px;line-height:18px;cursor:pointer}",
			".eso-pop-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.14))}",
			".eso-pop-btn:disabled{opacity:.4;cursor:not-allowed}",
			".eso-pop-btn.primary{border-color:transparent;background:var(--dsw-alias-button-primary-fill,#4d6bfe);color:var(--dsw-alias-label-primary-foreground,#fff)}",
			".eso-pop-btn.primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover,var(--dsw-alias-button-primary-fill,#4d6bfe))}",
			".eso-pop-btn.danger{border-color:var(--dsw-alias-state-error-primary,#e5484d);color:var(--dsw-alias-state-error-primary,#e5484d)}",
			".eso-pop-form{display:flex;flex-direction:column;gap:6px;flex:none;padding:0 10px 8px}",
			".eso-pop-field{display:flex;flex-direction:column;gap:3px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary,inherit)}",
			".eso-pop-input{box-sizing:border-box;width:100%;padding:5px 8px;border:.5px solid var(--dsw-alias-border-l4,rgba(128,128,128,.4));border-radius:var(--dsw-radius-sm,8px);outline:none;background:var(--dsw-alias-bg-layer-1,transparent);color:var(--dsw-alias-label-primary,inherit);font:inherit;font-size:13px;line-height:20px}",
			".eso-pop-input:focus{border-color:var(--dsw-alias-state-business-primary,#4d6bfe)}",
			"textarea.eso-pop-input{min-height:46px;max-height:92px;resize:none}",
			".eso-pop-fieldtitle{margin:0 14px 4px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary,inherit)}",
		].join("\n");
		//#endregion

		//#region 工具
		function format(template, params) {
			return String(template).replace(/\{(\w+)\}/g, (match, key) =>
				Object.prototype.hasOwnProperty.call(params, key) ? String(params[key]) : match);
		}
		function messageOf(cause) {
			return cause instanceof Error ? cause.message : String(cause);
		}
		/** v2.2 host Error.key 提取：优先 e.key，其次 message 前缀 `key:`，兜底正文词匹配。 */
		var CUSTOM_ERROR_KEYS = ["invalid", "duplicate", "limit", "readonly", "conflict", "missing"];
		function errorKeyOf(cause) {
			if (cause != null && typeof cause.key === "string" && CUSTOM_ERROR_KEYS.indexOf(cause.key) >= 0) return cause.key;
			var text = messageOf(cause);
			for (var index = 0; index < CUSTOM_ERROR_KEYS.length; index++) {
				var key = CUSTOM_ERROR_KEYS[index];
				if (text.slice(0, key.length + 1) === key + ":") return key;
			}
			var match = /\b(invalid|duplicate|limit|readonly|conflict|missing)\b/i.exec(text);
			return match == null ? null : match[1].toLowerCase();
		}
		/** RemoteResult 解包：{ok:true,value}|{ok:false,error:{message}}。 */
		function unwrap(result) {
			if (result != null && result.ok === true) return result.value;
			var detail = result != null && result.error != null ? result.error.message : "unknown remote error";
			throw new Error(detail);
		}
		/**
		 * M3 安全确认门（与 host 侧 ack 门配套，最终标记形态以 host 投递说明为准）：
		 * 未携带 ackRisks:true 启用非注册表来源时，host 返回需确认标记而不生效。
		 * 兼容两种返回形态，判定集中于此，host 签名落地后只需改这一处：
		 *   (a) RemoteResult 错误：error.code 命中约定码，或 message 命中关键词；
		 *   (b) 快照返回值内标记字段：host 落地形态为 `confirmRequired` 对象
		 *       （{id, method, ackField, reason}）；布尔旧形态
		 *       （ackRequired / needsAck / pendingAck === true）继续兼容。
		 */
		var ACK_REQUIRED_RE = /ackRisks|ack[_ -]?required|EXPERT_SOURCE_ACK|需要确认|确认后/i;
		var ACK_MARKER_FIELDS = ["ackRequired", "needsAck", "pendingAck"];
		function isAckRequiredError(error) {
			if (error == null) return false;
			return error.code === "expertSourceAckRequired" || ACK_REQUIRED_RE.test(String(error.message || ""));
		}
		function hasAckMarker(value) {
			if (value == null || typeof value !== "object") return false;
			if (ACK_MARKER_FIELDS.some(function (key) { return value[key] === true; })) return true;
			return value.confirmRequired != null && typeof value.confirmRequired === "object";
		}
		/**
		 * 下载扫描确认门（与 M3 ack 门同构；标记形态以 host 投递说明为准，宽松兼容）：
		 * sha256 验签通过但内容扫描命中时，host 返回 scanFindings + confirmRequired
		 * 标记且不落地安装；客户端弹双语警告对话框，确认后带 ackScan:true 重发。
		 */
		var SCAN_CONFIRM_RE = /ackScan|scan[_ -]?confirm|EXPERT_SOURCE_SCAN|扫描命中|扫描确认/i;
		function isScanConfirmError(error) {
			if (error == null) return false;
			return error.code === "expertSourceScanConfirmRequired" || SCAN_CONFIRM_RE.test(String(error.message || ""));
		}
		/** 命中明细提取：快照顶层优先，confirmRequired 内嵌兜底。 */
		function getScanFindings(value) {
			if (value == null || typeof value !== "object") return null;
			var direct = value.scanFindings;
			if (Array.isArray(direct) && direct.length > 0) return direct;
			var marker = value.confirmRequired;
			if (marker != null && typeof marker === "object") {
				var nested = marker.scanFindings;
				if (Array.isArray(nested) && nested.length > 0) return nested;
			}
			return null;
		}
		/** 扫描确认门标记判定：ackScan/download/update 语义的 confirmRequired 才触发确认流。 */
		function hasScanConfirmMarker(value) {
			if (value == null || typeof value !== "object") return false;
			var marker = value.confirmRequired;
			if (marker == null || typeof marker !== "object") return false;
			if (marker.ackField === "ackScan" || marker.method === "downloadSource" || marker.method === "updateSource") return true;
			// 宽松兜底：非 ackRisks 的确认门且携带命中明细时按扫描门处理。
			return marker.ackField !== "ackRisks" && getScanFindings(value) != null;
		}
		function firstText(record, keys) {
			for (var key of keys) {
				var text = record[key];
				if (typeof text === "string" && text !== "") return text;
			}
			return "";
		}
		/** 命中明细单行摘要：host 字段名未冻结（file/rule/detail 等以投递为准），逐组取首选字段。 */
		function findingText(finding) {
			if (finding == null || typeof finding !== "object") return String(finding);
			var parts = [];
			var primary = firstText(finding, ["file", "path", "entry", "target", "expert"]);
			var rule = firstText(finding, ["rule", "pattern", "match", "category", "reason"]);
			var detail = firstText(finding, ["detail", "message", "excerpt", "line", "description"]);
			if (primary !== "") parts.push(primary);
			if (rule !== "") parts.push(rule);
			if (detail !== "") parts.push(detail);
			if (parts.length === 0) {
				for (var key of Object.keys(finding)) {
					if (finding[key]) parts.push(finding[key]);
					if (parts.length >= 2) break;
				}
			}
			return parts.join(" · ") || "—";
		}
		var GITHUB_URL_RE = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/?$/;
		var LOCAL_PATH_RE = /^(~\/|\/|\.\/|\.\.\/)[^\s]*$/;
		function looksLikeSourceUrl(value) {
			return GITHUB_URL_RE.test(value) || LOCAL_PATH_RE.test(value);
		}
		function parseMirrorPrefixes(text) {
			return String(text).split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== "");
		}
		//#endregion

		function ProjectBoards({ sessionId, listBoards, readBoard, t }) {
			var h = React.createElement;
			var [name, setName] = React.useState("");
			var [refresh, setRefresh] = React.useState(0);
			var [list, setList] = React.useState(null);
			var [result, setResult] = React.useState(null);
			React.useEffect(() => {
				var current = true;
				listBoards(sessionId).then(value => {
					if (current) setList({ refresh, value });
				}, () => { if (current) setList({ refresh, error: true }); });
				return () => { current = false; };
			}, [sessionId, refresh, listBoards]);
			var inventory = list?.refresh === refresh ? list : null;
			var selected = inventory?.value?.boards.includes(name) ? name : "";
			React.useEffect(() => {
				if (!selected) return;
				var current = true;
				readBoard(sessionId, selected).then(value => {
					if (current) setResult({ refresh, selected, value });
				}, () => { if (current) setResult({ refresh, selected, error: true }); });
				return () => { current = false; };
			}, [sessionId, selected, refresh, readBoard]);
			var detail = result?.selected === selected && result.refresh === refresh ? result : null;
			var snapshot = detail?.value;
			var boards = inventory?.value?.boards;
			var statusNames = ["draft", "pending", "ready", "running", "done", "failed", "rejected", "escalated"];
			return h("section", { className: "eso-board", "aria-label": t("board.title") }, h("h3", null, t("board.title")),
				h("button", { type: "button", className: "eso-btn", onClick: () => setRefresh(n => n + 1) }, t("board.refresh")),
				(!inventory || (selected && !detail)) && h("p", { role: "status" }, t("board.loading")),
				(inventory?.error || detail?.error) && h("p", { role: "alert" }, t("board.error")),
				boards?.length === 0 && h("p", null, t("board.none")),
				boards?.length > 0 && h("select", { "aria-label": t("board.choose"), value: selected, onChange: e => { setResult(null); setName(e.target.value); } },
					h("option", { value: "" }, t("board.choose")), boards.map(id => h("option", { key: id, value: id }, id))),
				boards && boards.length < inventory.value.total && h("small", null, format(t("board.limit"), { shown: boards.length, total: inventory.value.total })),
				snapshot && h("div", null, h("p", null, format(t("board.rev"), { revision: snapshot.revision, shown: snapshot.tasks.length, total: snapshot.total })),
					h("ul", { "aria-label": selected }, snapshot.tasks.map(task => h("li", { key: selected + "/" + task.id },
						h("code", null, task.id), " · ", h("strong", null, task.title), " · ", statusNames.includes(task.status) ? t("board." + task.status) : task.status,
						task.owner && " · " + task.owner)))));
		}

		function importFailure(cause) {
			var reason = messageOf(cause).split("project-import/").pop();
			if (["kind", "field", "name", "source", "frontmatter", "unsupported-field", "body"].includes(reason)) return "import.invalid";
			if (reason === "file") return "import.size";
			if (reason === "duplicate") return "import.duplicate";
			if (reason === "stale-preview" || reason === "dependencies") return "import.stale";
			if (reason === "read-only") return "import.readOnly";
			if (["workspace-unavailable", "local-workspace-required", "catalog-unavailable", "outside-workspace"].includes(reason)) return "import.unavailable";
			return "import.fail";
		}

		function ProjectImportForm({ t, sessionId, kind, previewDefinition, confirmDefinition }) {
			var h = React.createElement;
			var [file, setFile] = React.useState(null);
			var [review, setReview] = React.useState(null);
			var [busy, setBusy] = React.useState(false);
			var [error, setError] = React.useState("");
			var [receipt, setReceipt] = React.useState("");
			var fileInput = React.useRef(null);
			async function preview() {
				if (!file || busy) return;
				setBusy(true); setError(""); setReceipt(""); setReview(null);
				try {
					if (file.size > 65536) throw new Error("project-import/file");
					var text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
					var input = { kind, source: file.name, text };
					var details = await previewDefinition(sessionId, input);
					setReview({ input, details });
				} catch (cause) { setError(importFailure(cause)); }
				finally { setBusy(false); }
			}
			async function confirm() {
				if (!review || busy) return;
				setBusy(true); setError("");
				try {
					var saved = await confirmDefinition(sessionId, review.input, review.details.token);
					setReceipt(saved.path); setFile(null); fileInput.current.value = "";
				} catch (cause) { setError(importFailure(cause)); }
				finally { setReview(null); setBusy(false); }
			}
			var details = review?.details;
			function row(label, content) { return h("div", null, h("dt", null, t(label)), h("dd", null, content)); }
			return h("div", { className: "eso-import" },
				h("label", null, t("import.file"), h("input", { ref: fileInput, type: "file", accept: ".md,text/markdown", disabled: busy || !sessionId,
					onChange: event => { setFile(event.target.files[0] ?? null); setReview(null); setError(""); setReceipt(""); } })),
				h("button", { type: "button", className: "eso-btn", disabled: !file || !sessionId || busy, onClick: preview }, t("import.preview")),
				details && h("div", { className: "eso-import-review" }, h("h5", null, details.name), h("p", null, details.description),
					h("dl", null, row("import.source", details.source), row("import.version", details.version), row("import.target", h("code", null, details.directory + "/" + details.path)),
						details.requiresSkills.length > 0 && row("import.dependencies", details.requiresSkills.join(", "))),
					h("pre", null, details.body), details.conflict && h("p", { role: "alert" }, t("import.duplicate")),
					details.missing.length > 0 && h("p", { role: "alert" }, format(t("import.missing"), { names: details.missing.join(", ") })),
					h("button", { type: "button", className: "eso-btn", disabled: busy, onClick: () => setReview(null) }, t("import.cancel")),
					h("button", { type: "button", className: "eso-btn", disabled: busy || details.conflict || details.missing.length > 0, onClick: confirm }, t("import.confirm"))),
				error && h("p", { role: "alert" }, t(error)), receipt && h("p", { role: "status" }, format(t("import.done"), { path: receipt })));
		}

		function ProjectImportSection({ t, useSessions, previewDefinition, confirmDefinition }) {
			var h = React.createElement;
			var sessions = useSessions(state => state.byId);
			var opened = Object.values(sessions).filter(row => (row.retainedBy.mainView ?? 0) > 0);
			var [choice, setChoice] = React.useState(undefined);
			var [kind, setKind] = React.useState("expert");
			var selected = opened.find(row => row.id === choice) ?? (choice === undefined && opened.length === 1 ? opened[0] : undefined);
			return h("section", { className: "eso-section", "aria-label": t("import.title") }, h("h4", { className: "eso-section-title" }, t("import.title")),
				h("p", { className: "eso-hint" }, t("import.hint")),
				h("label", null, t("import.session"), h("select", { value: selected?.id ?? "", onChange: event => setChoice(event.target.value) },
					h("option", { value: "" }, t("import.choose")), opened.map(row => h("option", { key: row.id, value: row.id }, row.displayTitle || row.id)))),
				h("label", null, t("import.kind"), h("select", { value: kind, onChange: event => setKind(event.target.value) },
					h("option", { value: "expert" }, t("import.expert")), h("option", { value: "skill" }, t("import.skill")))),
				h(ProjectImportForm, { key: JSON.stringify([selected?.id, kind]), sessionId: selected?.id, kind, t, previewDefinition, confirmDefinition }));
		}

		//#region 面板组件
		/**
		 * 专家来源设置面板。
		 * @param props t 为宿主注入的翻译函数（locale: NS，语言切换自动重渲染）；
		 *        remote 为挂载后的 `remote.expertSources` API。
		 */
		function ExpertSourcesSettings(props) {
			var uiPrimitives = require("@deepseek-ai/dsh-client-ui-primitives");
			var Menu = uiPrimitives.Menu;
			var IconChevronDownOutlineRegular = uiPrimitives.IconChevronDownOutlineRegular;
			var t = props.t;
			var remote = props.remote;
			var state = React.useState(null);
			var snapshot = state[0];
			var setSnapshot = state[1];
			var errorState = React.useState(null);
			var error = errorState[0];
			var setError = errorState[1];
			var busyState = React.useState(false);
			var busy = busyState[0];
			var setBusy = busyState[1];
			var noticeState = React.useState("");
			var notice = noticeState[0];
			var setNotice = noticeState[1];
			var confirmState = React.useState(null);
			var confirmId = confirmState[0];
			var setConfirmId = confirmState[1];
			/** M3 确认门：待用户确认启用的来源（null=无待确认）。 */
			var ackPendingState = React.useState(null);
			var ackPending = ackPendingState[0];
			var setAckPending = ackPendingState[1];
			/** 下载扫描确认门：待用户确认的扫描命中（null=无待确认）。 */
			var scanPendingState = React.useState(null);
			var scanPending = scanPendingState[0];
			var setScanPending = scanPendingState[1];
			/** T4 推荐配置：待确认的预览计划（null=无待确认；{download,enableOnly,disable,note}）。 */
			var recPendingState = React.useState(null);
			var recPending = recPendingState[0];
			var setRecPending = recPendingState[1];
			var mirrorState = React.useState(null);
			var mirrorText = mirrorState[0];
			var setMirrorText = mirrorState[1];
			var addState = React.useState("");
			var addUrl = addState[0];
			var setAddUrl = addState[1];
			// v2.2 自定义专家：表单（null=收起）、行内删除两步确认、来源行展开状态。
			var customFormState = React.useState(null);
			var customForm = customFormState[0];
			var setCustomForm = customFormState[1];
			var confirmDeleteSlugState = React.useState(null);
			var confirmDeleteSlug = confirmDeleteSlugState[0];
			var setConfirmDeleteSlug = confirmDeleteSlugState[1];
			var expandedSourceState = React.useState(null);
			var expandedSourceId = expandedSourceState[0];
			var setExpandedSourceId = expandedSourceState[1];
			var copyPickState = React.useState(null);
			var copyPick = copyPickState[0];
			var setCopyPick = copyPickState[1];
			var copyMenuState = React.useState(false);
			var copyMenuOpen = copyMenuState[0];
			var setCopyMenuOpen = copyMenuState[1];
			var copyPickInputId = React.useId();

			var accept = React.useCallback(function (next) {
				setSnapshot(next);
				if (mirrorText === null) setMirrorText(next.mirrorPrefixes.join("\n"));
			}, [mirrorText]);

			React.useEffect(function () {
				var alive = true;
				void remote.getSources().then(function (result) {
					if (!alive) return;
					accept(unwrap(result));
				}).catch(function (cause) {
					if (alive) setError(messageOf(cause));
				});
				return function () { alive = false; };
			}, [remote]);

			/** 所有写操作的统一通道：Typert Remote → host（settings.mutate 乐观锁在 host 侧）。 */
			var mutate = React.useCallback(function (invoke, okMessage) {
				if (busy) return;
				setBusy(true);
				setError(null);
				setNotice("");
				void Promise.resolve().then(invoke).then(function (result) {
					accept(unwrap(result));
					setNotice(okMessage);
				}).catch(function (cause) {
					setError(messageOf(cause));
					// 失败的变更不返回快照，但 host 已把失败状态记到来源行
					// （verifyFailed/scanRejected/error + statusDetail）——拉一次快照
					// 让行状态与详情刷新，否则行内状态停留为旧值。
					void remote.getSources().then(function (result) {
						accept(unwrap(result));
					}).catch(function () { /* 快照刷新失败时保留原错误提示 */ });
				}).finally(function () {
					setBusy(false);
				});
			}, [busy, accept]);

			if (snapshot === null) {
				return React.createElement("div", { className: "eso-panel" },
					React.createElement("p", { className: "eso-hint" }, t("settings.loading")),
					error === null ? null : React.createElement("div", { className: "eso-error", role: "alert" }, format(t("status.error"), {}) + "：" + error));
			}

			var sources = snapshot.sources;
			var statusLabel = function (source) {
				var key = "status." + source.status;
				return t(key);
			};
			var statusClass = function (source) {
				return source.status === "verifyFailed" || source.status === "scanRejected" || source.status === "error"
					? "eso-status red"
					: "eso-status";
			};

			/**
			 * T4 推荐计划（按快照 recommended/recommendedNote 渲染，bundled-core 不动）：
			 * download=推荐来源未下载；enableOnly=已下载未启用；disable=非内置、非推荐且启用中。
			 */
			var computeRecommendedPlan = function (snap) {
				var download = [];
				var enableOnly = [];
				var disable = [];
				for (var source of snap.sources) {
					if (source.builtin === true || source.id === BUILTIN_SOURCE_ID) continue;
					// v2.2 custom 伪来源不参与推荐配置（启停在自定义专家区管理）。
					if (source.custom === true) continue;
					if (source.recommended === true) {
						if (source.installedVersion === null) download.push(source);
						else if (source.enabled !== true) enableOnly.push(source);
					} else if (source.enabled === true) {
						disable.push(source);
					}
				}
				return {
					download: download,
					enableOnly: enableOnly,
					disable: disable,
					note: typeof snap.recommendedNote === "string" ? snap.recommendedNote : null,
				};
			};
			var openRecommendedPreview = function () {
				if (busy) return;
				setRecPending(computeRecommendedPlan(snapshot));
			};

			/** 去重组 rule 透出：已知规则映射双语词条，未知规则原样透出（不猜测）。 */
			var DEDUP_RULE_KEYS = {
				"agency-path-pair": "dedup.rule.agency-path-pair",
				"name-match": "dedup.rule.name-match",
				"mixed": "dedup.rule.mixed",
			};
			var dedupRuleLabel = function (rule) {
				return DEDUP_RULE_KEYS[rule] != null ? t(DEDUP_RULE_KEYS[rule]) : rule;
			};
			/** 来源 id → 展示名（快照行缺失时回退 id，不崩溃）。 */
			var sourceNameOf = function (sourceId) {
				var entry = sources.find(function (item) { return item.id === sourceId; });
				return entry != null ? entry.name : sourceId;
			};

			/** setSourceEnabled 统一执行通道：ackRisks=false 首发探测确认门，确认后 true 重发。 */
			var runSetEnabled = function (source, enabling, ackRisks, doneMessage) {
				if (busy) return;
				setBusy(true);
				setError(null);
				setNotice("");
				void Promise.resolve().then(function () {
					return remote.setSourceEnabled(source.id, enabling, snapshot.revision, ackRisks);
				}).then(function (result) {
					var ackNeeded = enabling && ackRisks !== true && (
						(result != null && result.ok !== true && isAckRequiredError(result.error)) ||
						(result != null && result.ok === true && hasAckMarker(result.value)));
					if (ackNeeded) {
						// 需确认标记：不采纳快照（不生效），弹确认对话框等待用户裁决。
						setAckPending(source);
						return;
					}
					accept(unwrap(result));
					setNotice(doneMessage);
				}).catch(function (cause) {
					setError(messageOf(cause));
					void remote.getSources().then(function (result) {
						accept(unwrap(result));
					}).catch(function () { /* 快照刷新失败时保留原错误提示 */ });
				}).finally(function () {
					setBusy(false);
				});
			};

			/** 下载/更新统一执行通道：ackScan=false 首发探测扫描确认门，确认后 true 重发。 */
			var runFetch = function (source, channel, kind, ackScan) {
				if (busy) return;
				setBusy(true);
				setError(null);
				setNotice("");
				void Promise.resolve().then(function () {
					return kind === "update"
						? remote.updateSource(source.id, channel, snapshot.revision, ackScan)
						: remote.downloadSource(source.id, channel, snapshot.revision, ackScan);
				}).then(function (result) {
					var scanNeeded = ackScan !== true && (
						(result != null && result.ok !== true && isScanConfirmError(result.error)) ||
						(result != null && result.ok === true && hasScanConfirmMarker(result.value)));
					if (scanNeeded) {
						var value = result != null && result.ok === true ? result.value : null;
						if (value != null) {
							// 快照携带 skippedSymlinks/行内扫描摘要，随确认流刷新（revision 未变）。
							accept(value);
						} else {
							void remote.getSources().then(function (fresh) {
								accept(unwrap(fresh));
							}).catch(function () { /* 快照刷新失败时保留原错误提示 */ });
						}
						setScanPending({
							source: source, channel: channel, kind: kind,
							findings: value != null ? getScanFindings(value) : null,
						});
						return;
					}
					accept(unwrap(result));
					setNotice(kind === "update" ? t("sources.updateStarted") : t("sources.downloadStarted"));
				}).catch(function (cause) {
					setError(messageOf(cause));
					void remote.getSources().then(function (result) {
						accept(unwrap(result));
					}).catch(function () { /* 快照刷新失败时保留原错误提示 */ });
				}).finally(function () {
					setBusy(false);
				});
			};

			/** 启用/停用开关入口：启用走 M3 确认门；拒绝路径=不发送请求、保持停用。 */
			var toggleSource = function (source) {
				if (busy) return;
				if (source.enabled !== true) {
					runSetEnabled(source, true, false, t("sources.enabledDone"));
				} else {
					runSetEnabled(source, false, false, t("sources.disabledDone"));
				}
			};

			/** M3 确认对话框（双语，alertdialog 语义）：确认=带 ackRisks:true 重发；取消=保持停用。 */
			var ackDialog = ackPending === null ? null : React.createElement("div", {
				className: "eso-modal-overlay",
				onKeyDown: function (event) {
					if (event.key !== "Escape") return;
					setAckPending(null);
					setNotice(t("sources.ackCancelled"));
				},
			}, React.createElement("div", {
				className: "eso-modal", role: "alertdialog", "aria-modal": "true",
				"aria-labelledby": "eso-ack-title", "aria-describedby": "eso-ack-body",
			},
				React.createElement("h4", { className: "eso-modal-title", id: "eso-ack-title" },
					format(t("sources.ackTitle"), { name: ackPending.name })),
				React.createElement("p", { className: "eso-modal-body", id: "eso-ack-body" }, t("sources.ackBody")),
				React.createElement("div", { className: "eso-modal-actions" },
					React.createElement("button", {
						type: "button", className: "eso-btn", autoFocus: true, disabled: busy,
						onClick: function () {
							setAckPending(null);
							setNotice(t("sources.ackCancelled"));
						},
					}, t("sources.ackCancel")),
					React.createElement("button", {
						type: "button", className: "eso-btn danger", disabled: busy,
						onClick: function () {
							var pending = ackPending;
							setAckPending(null);
							runSetEnabled(pending, true, true, t("sources.enabledDone"));
						},
					}, t("sources.ackConfirm")))));

			/**
			 * 下载扫描确认对话框（双语，alertdialog 语义）：
			 * 列命中明细，明示「已过 sha256 验签；内容为第三方 persona，自动扫描非安全审查」；
			 * 确认=带 ackScan:true 重发；取消=中止本次安装。
			 */
			var scanDialog = scanPending === null ? null : (function () {
				var findings = Array.isArray(scanPending.findings) ? scanPending.findings : [];
				var shown = findings.slice(0, 10);
				return React.createElement("div", {
					className: "eso-modal-overlay",
					onKeyDown: function (event) {
						if (event.key !== "Escape") return;
						setScanPending(null);
						setNotice(t("sources.scanCancelled"));
					},
				}, React.createElement("div", {
					className: "eso-modal", role: "alertdialog", "aria-modal": "true",
					"aria-labelledby": "eso-scan-title", "aria-describedby": "eso-scan-body",
				},
					React.createElement("h4", { className: "eso-modal-title", id: "eso-scan-title" },
						format(t("sources.scanTitle"), { name: scanPending.source.name })),
					React.createElement("p", { className: "eso-modal-body", id: "eso-scan-body" }, t("sources.scanBody")),
					findings.length === 0 ? null : React.createElement("div", null,
						React.createElement("p", { className: "eso-hint" }, t("sources.scanFindingsTitle")),
						React.createElement("ul", { className: "eso-modal-list" },
							shown.map(function (finding, index) {
								return React.createElement("li", { key: index }, findingText(finding));
							}),
							findings.length > shown.length ? React.createElement("li", null,
								format(t("sources.scanMore"), { count: findings.length - shown.length })) : null)),
					React.createElement("div", { className: "eso-modal-actions" },
						React.createElement("button", {
							type: "button", className: "eso-btn", autoFocus: true, disabled: busy,
							onClick: function () {
								setScanPending(null);
								setNotice(t("sources.scanCancelled"));
							},
						}, t("sources.scanCancel")),
						React.createElement("button", {
							type: "button", className: "eso-btn danger", disabled: busy,
							onClick: function () {
								var pending = scanPending;
								setScanPending(null);
								runFetch(pending.source, pending.channel, pending.kind, true);
							},
						}, t("sources.scanConfirm")))));
			})();

			/**
			 * T4 推荐配置预览对话框（双语，alertdialog 语义）：
			 * 按快照 recommended/recommendedNote 列出将下载启用/将停用的来源，
			 * 双语说明透出；确认后循环既有方法执行（download→enable→setSourceEnabled
			 * 停用非推荐），bundled-core 不动。下载扫描确认门按预览确认自动带
			 * ackScan:true 重发，命中明细保留在来源行。
			 */
			var recListBlock = function (title, list) {
				if (list.length === 0) return null;
				return React.createElement("div", null,
					React.createElement("p", { className: "eso-hint" }, title),
					React.createElement("ul", { className: "eso-modal-list" },
						list.map(function (source) {
							return React.createElement("li", { key: source.id }, source.name);
						})));
			};
			var recDialog = recPending === null ? null : (function () {
				var plan = recPending;
				var empty = plan.download.length === 0 && plan.enableOnly.length === 0 && plan.disable.length === 0;
				return React.createElement("div", {
					className: "eso-modal-overlay",
					onKeyDown: function (event) {
						if (event.key !== "Escape") return;
						setRecPending(null);
					},
				}, React.createElement("div", {
					className: "eso-modal", role: "alertdialog", "aria-modal": "true",
					"aria-labelledby": "eso-rec-title", "aria-describedby": "eso-rec-body",
				},
					React.createElement("h4", { className: "eso-modal-title", id: "eso-rec-title" }, t("rec.previewTitle")),
					React.createElement("p", { className: "eso-modal-body", id: "eso-rec-body" }, t("rec.scanHint")),
					empty ? React.createElement("p", { className: "eso-modal-body" }, t("rec.noChanges")) : React.createElement("div", null,
						recListBlock(t("rec.willDownload"), plan.download),
						recListBlock(t("rec.willEnableOnly"), plan.enableOnly),
						recListBlock(t("rec.willDisable"), plan.disable)),
					plan.note === null ? null : React.createElement("p", { className: "eso-hint" }, t("rec.noteLabel") + " " + plan.note),
					React.createElement("div", { className: "eso-modal-actions" },
						React.createElement("button", {
							type: "button", className: "eso-btn", autoFocus: true, disabled: busy,
							onClick: function () { setRecPending(null); },
						}, t("rec.cancel")),
						React.createElement("button", {
							type: "button", className: "eso-btn danger", disabled: busy || empty,
							onClick: function () { setRecPending(null); runApplyRecommended(plan); },
						}, t("rec.confirm")))));
			})();

			/**
			 * T4 推荐配置批量执行：以最新快照 revision 起链，逐推荐来源
			 * download（扫描确认门命中→ackScan:true 重发并计数）→ enable（已启用跳过），
			 * 再逐非推荐来源 setSourceEnabled(false)（builtin/bundled-core 恒跳过）。
			 * 任一步失败即中断并刷新快照（host 乐观锁保证无半写 revision）。
			 */
			var runApplyRecommended = function (plan) {
				if (busy || plan == null) return;
				setBusy(true);
				setError(null);
				setNotice(t("rec.applying"));
				var scanHits = 0;
				void remote.getSources().then(function (first) {
					var chain = Promise.resolve(unwrap(first));
					var chainStep = function (step) {
						chain = chain.then(step);
					};
					var downloadStep = function (source) {
						chainStep(function (snap) {
							return Promise.resolve(remote.downloadSource(source.id, "github", snap.revision, false))
								.then(function (result) {
									var scanNeeded = (result != null && result.ok !== true && isScanConfirmError(result.error)) ||
										(result != null && result.ok === true && hasScanConfirmMarker(result.value));
									if (!scanNeeded) return unwrap(result);
									var value = result != null && result.ok === true ? result.value : null;
									var findings = value != null ? getScanFindings(value) : null;
									scanHits += Array.isArray(findings) ? findings.length : 0;
									return Promise.resolve(remote.downloadSource(source.id, "github", snap.revision, true)).then(unwrap);
								});
						});
					};
					var enableStep = function (source) {
						chainStep(function (snap) {
							var fresh = snap.sources.find(function (entry) { return entry.id === source.id; });
							if (fresh == null || fresh.enabled === true || fresh.builtin === true) return snap;
							return Promise.resolve(remote.setSourceEnabled(source.id, true, snap.revision, true)).then(unwrap);
						});
					};
					var disableStep = function (source) {
						chainStep(function (snap) {
							var fresh = snap.sources.find(function (entry) { return entry.id === source.id; });
							if (fresh == null || fresh.enabled !== true || fresh.builtin === true || fresh.custom === true) return snap;
							return Promise.resolve(remote.setSourceEnabled(source.id, false, snap.revision, true)).then(unwrap);
						});
					};
					for (var source of plan.download) { downloadStep(source); enableStep(source); }
					for (var source of plan.enableOnly) { enableStep(source); }
					for (var source of plan.disable) { disableStep(source); }
					return chain;
				}).then(function (snap) {
					accept(snap);
					setNotice(scanHits > 0 ? format(t("rec.doneScan"), { count: scanHits }) : t("rec.done"));
				}).catch(function (cause) {
					setError(messageOf(cause));
					void remote.getSources().then(function (result) {
						accept(unwrap(result));
					}).catch(function () { /* 快照刷新失败时保留原错误提示 */ });
				}).finally(function () {
					setBusy(false);
				});
			};

			/**
			 * v2.2 自定义专家（用户反馈：自定义专家管理 UI + per-expert 启停）。
			 * 写路径单一：custom 启停走 saveCustom 的 enabled 参数；setExpertEnabled
			 * 对 custom 伪来源只读（host 拒绝）。错误按 host Error.key 双语分支渲染。
			 */
			var customList = Array.isArray(snapshot.customExperts) ? snapshot.customExperts : [];
			var customDegraded = snapshot.customExpertsError != null ? String(snapshot.customExpertsError) : null;
			var CUSTOM_QUOTA_MAX = 200;
			var customQuota = customList.length;
			var copyOptions = [{ id: "", label: "—" }];
			for (var item of sources) {
				if (item.custom === true) continue;
				var list = Array.isArray(item.files) ? item.files : [];
				for (var entry of list) {
					var label = sourceNameOf(item.id) + " / " + (entry.name != null && entry.name !== "" ? entry.name : entry.file);
					copyOptions.push({ id: JSON.stringify({ sourceId: item.id, file: entry.file }), label: label });
				}
			}
			var copyPickId = copyPick == null ? "" : JSON.stringify(copyPick);
			var copyOption = copyOptions.find(function (option) { return option.id === copyPickId; });
			var copyPickLabel = copyOption == null ? "—" : copyOption.label;
			var copyMenuVisible = copyMenuOpen && !busy && copyOptions.length > 1;
			var customErrorText = function (cause) {
				var key = errorKeyOf(cause);
				return key != null ? t("custom.err." + key) : messageOf(cause);
			};
			var refreshAfterError = function () {
				void remote.getSources().then(function (result) { accept(unwrap(result)); }).catch(function () { /* 保留原错误提示 */ });
			};
			var runSaveCustom = function (input, enabled, okMessage) {
				if (busy) return;
				setBusy(true); setError(null); setNotice("");
				void Promise.resolve().then(function () {
					return remote.saveCustom(input, enabled, snapshot.revision);
				}).then(function (result) {
					accept(unwrap(result));
					setCustomForm(null);
					setNotice(okMessage);
				}).catch(function (cause) {
					setError(customErrorText(cause));
					refreshAfterError();
				}).finally(function () { setBusy(false); });
			};
			/** 行内启停：custom 记录无 prompt 下发——先 getCustom 取详情再 saveCustom 翻转。 */
			var runToggleCustom = function (record) {
				if (busy) return;
				setBusy(true); setError(null); setNotice("");
				void Promise.resolve().then(function () {
					return remote.getCustom(record.slug);
				}).then(function (result) { return unwrap(result); }).then(function (detail) {
					return remote.saveCustom({
						slug: detail.slug,
						name: detail.name,
						description: detail.description,
						prompt: detail.prompt,
						division: detail.division == null ? undefined : detail.division,
						emoji: detail.emoji == null ? undefined : detail.emoji,
					}, !(detail.enabled === true), snapshot.revision);
				}).then(function (result) {
					accept(unwrap(result));
					setNotice(t("custom.toggled"));
				}).catch(function (cause) {
					setError(customErrorText(cause));
					refreshAfterError();
				}).finally(function () { setBusy(false); });
			};
			var runEditCustom = function (record) {
				if (busy) return;
				setBusy(true); setError(null);
				void Promise.resolve().then(function () {
					return remote.getCustom(record.slug);
				}).then(function (result) {
					var detail = unwrap(result);
					setCustomForm({
						slug: detail.slug,
						name: detail.name,
						description: detail.description,
						prompt: detail.prompt,
						division: detail.division == null ? "" : detail.division,
						emoji: detail.emoji == null ? "" : detail.emoji,
						enabled: detail.enabled === true,
						copyFrom: null,
					});
				}).catch(function (cause) { setError(customErrorText(cause)); })
				.finally(function () { setBusy(false); });
			};
			var runDeleteCustom = function (record) {
				if (busy) return;
				setBusy(true); setError(null); setNotice("");
				void Promise.resolve().then(function () {
					return remote.deleteCustom(record.slug, snapshot.revision);
				}).then(function (result) {
					accept(unwrap(result));
					setNotice(t("custom.deleted"));
				}).catch(function (cause) {
					setError(customErrorText(cause));
					refreshAfterError();
				}).finally(function () {
					setConfirmDeleteSlug(null);
					setBusy(false);
				});
			};
			/** 从来源专家复制：元数据预填 + getExpertContent 读取正文预填 prompt
			 *  （读取失败按 Error.key 双语提示，表单保留可手填）。 */
			var openCopyForm = function (source, fileEntry) {
				setCopyMenuOpen(false);
				var baseName = fileEntry.file.split("/").pop().replace(/\.md$/, "");
				var ref = { sourceId: source.id, file: fileEntry.file };
				setCustomForm({
					slug: null,
					name: fileEntry.name != null && fileEntry.name !== "" ? fileEntry.name : baseName,
					description: "",
					prompt: "",
					division: "", emoji: "",
					enabled: true,
					copyFrom: source.id + "/" + fileEntry.file,
					loadingContent: true,
				});
				void Promise.resolve().then(function () {
					return remote.getExpertContent(ref);
				}).then(function (result) {
					var detail = unwrap(result);
					setCustomForm(function (form) {
						return form == null ? form : Object.assign({}, form, { prompt: detail.content, loadingContent: false });
					});
				}).catch(function (cause) {
					var key = errorKeyOf(cause);
					setError(key != null ? t("custom.err." + key) : t("custom.err.invalid"));
					setCustomForm(function (form) {
						return form == null ? form : Object.assign({}, form, { loadingContent: false, contentFailed: true });
					});
				});
			};
			/** 表单提交：本地只做非空短路（精确校验由 host 产出 Error.key 双语提示）。 */
			var runSubmitCustom = function () {
				if (busy || customForm == null) return;
				var input = {
					slug: customForm.slug == null || customForm.slug === "" ? undefined : customForm.slug,
					name: customForm.name,
					description: customForm.description,
					prompt: customForm.prompt,
					division: customForm.division === "" ? undefined : customForm.division,
					emoji: customForm.emoji === "" ? undefined : customForm.emoji,
				};
				if (typeof input.name !== "string" || input.name.trim() === "" ||
					typeof input.description !== "string" || input.description.trim() === "" ||
					typeof input.prompt !== "string" || input.prompt === "") {
					setError(t("custom.err.invalid"));
					return;
				}
				runSaveCustom(input, customForm.enabled === true, t("custom.saved"));
			};
			/** per-expert 启停（CatalogSnapshot 粒度）：custom 伪来源 readonly 由 host 拒绝，
			 *  client 侧对 custom 行直接置灰不发起请求。 */
			var runSetExpertEnabled = function (source, fileEntry, enabling) {
				if (busy) return;
				setBusy(true); setError(null); setNotice("");
				void Promise.resolve().then(function () {
					return remote.setExpertEnabled({ sourceId: source.id, file: fileEntry.file }, enabling, snapshot.revision);
				}).then(function (result) {
					accept(unwrap(result));
					setNotice(t("custom.done"));
				}).catch(function (cause) {
					setError(customErrorText(cause));
					refreshAfterError();
				}).finally(function () { setBusy(false); });
			};

			var rows = sources.map(function (source) {
				var locked = source.builtin === true;
				// v2.2 custom 伪来源：仅作管理入口展示（启停/下载/删除均走自定义专家区）。
				var isCustomPseudo = source.custom === true;
				// legacy-adapted 以 builtin:false 上报（可停用），但 host 拒删（随包迁移冻结数据）：
				// 客户端按 id 冻结删除入口，与 host remoteRemoveSource 的拒绝逻辑保持一致。
				var frozen = source.id === LEGACY_SOURCE_ID;
				var removable = !locked && !frozen && !isCustomPseudo;
				var downloading = source.status === "downloading" || busy;
				var confirmingRemove = confirmId === source.id;
				// v2.2 行级专家清单（host 未投递时缺省空数组）与展开状态。
				var fileList = Array.isArray(source.files) ? source.files : [];
				var expanded = expandedSourceId === source.id;
				// 行内扫描命中/跳过符号链接摘要：行级字段优先，快照顶层兜底（host 投递形态兼容）。
				var rowScanFindings = Array.isArray(source.scanFindings) && source.scanFindings.length > 0
					? source.scanFindings
					: (Array.isArray(snapshot.scanFindings) && snapshot.scanFindings.length > 0 ? snapshot.scanFindings : []);
				var rowSkippedSymlinks = Array.isArray(source.skippedSymlinks) && source.skippedSymlinks.length > 0
					? source.skippedSymlinks
					: (Array.isArray(snapshot.skippedSymlinks) && snapshot.skippedSymlinks.length > 0 ? snapshot.skippedSymlinks : []);
				return React.createElement("li", { key: source.id, className: "eso-row" },
					React.createElement("div", { className: "eso-row-main" },
						React.createElement("span", { className: "eso-name" }, source.name),
						locked ? React.createElement("span", { className: "eso-badge", title: t("sources.builtinHint") }, t("sources.builtin")) : null,
						source.recommended === true ? React.createElement("span", { className: "eso-badge rec" }, t("rec.recommended")) : null,
						frozen ? React.createElement("span", { className: "eso-meta", title: t("sources.legacyHint") }, t("sources.legacyHint")) : null,
						isCustomPseudo ? React.createElement("span", { className: "eso-badge rec" }, t("custom.badge")) : null,
						source.upstream === "" ? null : React.createElement("a", {
							className: "eso-link", href: source.upstream, target: "_blank", rel: "noreferrer",
						}, source.upstream),
						React.createElement("span", { className: "eso-meta" }, t("sources.license") + "：" + (source.license === "" ? "—" : source.license)),
						React.createElement("span", { className: "eso-meta" }, t("sources.version") + "：" + (source.installedVersion === null ? t("sources.notInstalled") : source.installedVersion))),
					React.createElement("div", { className: statusClass(source), role: "status" },
						statusLabel(source),
						source.statusDetail === null ? null : React.createElement("span", { className: "eso-status-detail" }, source.statusDetail),
						rowScanFindings.length === 0 ? null : React.createElement("span", {
							className: "eso-status-detail",
							title: rowScanFindings.slice(0, 10).map(findingText).join("\n"),
						}, format(t("sources.scanHits"), { count: rowScanFindings.length })),
						rowSkippedSymlinks.length === 0 ? null : React.createElement("span", {
							className: "eso-status-detail",
							title: rowSkippedSymlinks.slice(0, 10).join("\n"),
						}, format(t("sources.skippedSymlinks"), { count: rowSkippedSymlinks.length }))),
					React.createElement("div", { className: "eso-actions" },
						// T2 反馈④：启用控制只标『启用』（选中=启用），去掉『停用』歧义措辞。
						// v2.2 custom 伪来源行置灰并在自定义专家区管理（host 对 custom readonly）。
						React.createElement("label", { className: "eso-toggle", title: isCustomPseudo ? t("custom.manageHint") : undefined },
							React.createElement("input", {
								type: "checkbox", checked: source.enabled, disabled: locked || downloading || isCustomPseudo,
								"aria-label": format(t("sources.toggle"), { name: source.name }),
								onChange: function () { toggleSource(source); },
							}),
							React.createElement("span", null, t("sources.enable"))),
						isCustomPseudo ? null : React.createElement("button", {
							type: "button", className: "eso-btn", disabled: downloading,
							onClick: function () { runFetch(source, "github", "download", false); },
						}, t("sources.downloadGithub")),
						isCustomPseudo ? null : React.createElement("button", {
							type: "button", className: "eso-btn", disabled: downloading,
							onClick: function () { runFetch(source, "cdn", "download", false); },
						}, t("sources.downloadCdn")),
						isCustomPseudo ? null : React.createElement("button", {
							type: "button", className: "eso-btn", disabled: downloading,
							onClick: function () { runFetch(source, "cdn", "update", false); },
						}, t("sources.update")),
						isCustomPseudo ? null : React.createElement("button", {
							type: "button", className: "eso-btn", disabled: downloading,
							"aria-expanded": expanded,
							onClick: function () { setExpandedSourceId(expanded ? null : source.id); },
						}, (expanded ? "▾ " : "▸ ") + t("files.toggle") + "（" + fileList.length + "）"),
						removable ? React.createElement("button", {
							type: "button", className: "eso-btn danger", disabled: downloading,
							"aria-label": format(t("sources.removeToggle"), { name: source.name }),
							onClick: function () {
								if (!confirmingRemove) {
									setConfirmId(source.id);
									return;
								}
								setConfirmId(null);
								mutate(function () {
									return remote.removeSource(source.id, snapshot.revision);
								}, t("sources.removed"));
							},
							onBlur: function () {
								if (confirmId === source.id) setConfirmId(null);
							},
						}, confirmingRemove ? t("sources.removeConfirm") : t("sources.remove")) : null),
					expanded && fileList.length > 0 ? React.createElement("ul", { className: "eso-files" },
						fileList.map(function (entry) {
							var effectiveEnabled = entry.enabled !== false && entry.disabled !== true;
							var greyed = isCustomPseudo;
							var badges = [];
							if (entry.disabled === true) badges.push(React.createElement("span", { key: "dis", className: "eso-status red" }, t("custom.disabledBadge")));
							if (entry.shadowed === true) badges.push(React.createElement("span", { key: "sha", className: "eso-badge" }, t("dedup.shadowed")));
							if (entry.custom === true) badges.push(React.createElement("span", { key: "cus", className: "eso-badge" }, t("custom.badge")));
							return React.createElement("li", { key: entry.file, className: "eso-file-row" + (effectiveEnabled ? "" : " disabled") },
								React.createElement("span", { className: "eso-dedup-file" }, entry.file),
								entry.name == null || entry.name === "" ? null : React.createElement("span", { className: "eso-name" }, entry.name),
								entry.title == null || entry.title === "" || entry.title === entry.name ? null : React.createElement("span", { className: "eso-meta" }, entry.title),
								badges,
								React.createElement("label", { className: "eso-toggle" },
									React.createElement("input", {
										type: "checkbox", checked: effectiveEnabled,
										disabled: greyed || downloading,
										title: greyed ? t("custom.manageHint") : undefined,
										"aria-label": entry.file,
										onChange: function () { runSetExpertEnabled(source, entry, !effectiveEnabled); },
									}),
									React.createElement("span", null, t("sources.enable"))),
								greyed ? React.createElement("span", { className: "eso-meta" }, t("custom.manageHint")) : null);
						})) : null);
			});

			var conflicts = snapshot.conflicts.map(function (conflict, index) {
				return React.createElement("li", { key: conflict.expert + ":" + index },
					format(t("conflicts.item"), { expert: conflict.expert, sources: conflict.sources.join(" / ") }));
			});

			var mirrorValid = function (list) {
				return list.every(function (prefix) { return /^https?:\/\//.test(prefix); });
			};

			return React.createElement("div", { className: "eso-panel" },
				React.createElement("div", { className: "eso-toolbar" },
					// T2 反馈①：section 主标题直接用插件名，保留一行小字副标『专家来源管理』。
					React.createElement("h3", { className: "eso-title" }, t("settings.title")),
					React.createElement("span", { className: "eso-subtitle" }, t("settings.subtitle")),
					React.createElement("span", { className: "eso-spacer" }),
					React.createElement("button", {
						type: "button", className: "eso-btn", disabled: busy,
						onClick: function () {
							mutate(function () { return remote.getSources(); }, "");
						},
					}, t("settings.reload"))),
				React.createElement("p", { className: "eso-desc" }, t("settings.desc")),
				props.previewDefinition && React.createElement(ProjectImportSection, { t, useSessions: props.useSessions, previewDefinition: props.previewDefinition, confirmDefinition: props.confirmDefinition }),
				React.createElement("section", { className: "eso-section", "aria-label": t("rec.title") },
					React.createElement("h4", { className: "eso-section-title" }, t("rec.title")),
					React.createElement("p", { className: "eso-hint" }, t("rec.desc")),
					React.createElement("div", null,
						React.createElement("button", {
							type: "button", className: "eso-btn", disabled: busy,
							onClick: function () { openRecommendedPreview(); },
						}, t("rec.apply")))),
				error === null ? null : React.createElement("div", { className: "eso-error", role: "alert" }, format(t("status.error"), {}) + "：" + error),
				conflicts.length === 0 ? null : React.createElement("section", { className: "eso-conflicts", "aria-label": t("conflicts.title") },
					React.createElement("p", { className: "eso-conflicts-title" }, t("conflicts.title")),
					React.createElement("p", null, t("conflicts.desc")),
					React.createElement("p", { className: "eso-hint" }, t("conflicts.classes")),
					React.createElement("ul", null, conflicts)),
				React.createElement("ul", { className: "eso-list", "aria-label": t("settings.subtitle") },
					rows.length === 0 ? React.createElement("li", { className: "eso-hint" }, t("sources.empty")) : rows),
				/**
				 * v2.2 自定义专家管理区（用户反馈：自定义专家管理 UI + 限额 + 复制预填）。
				 * 列表=快照 customExperts 摘要；表单编辑走 getCustom 取详情回填；
				 * 新建 slug 由 host 生成；quota n/200 满员禁用新建；customExpertsError 降级展示。
				 */
				React.createElement("section", { className: "eso-section", "aria-label": t("custom.title") },
					React.createElement("h4", { className: "eso-section-title" },
						t("custom.title"),
						React.createElement("span", { className: "eso-subtitle" },
							format(t("custom.quota"), { count: customQuota, max: CUSTOM_QUOTA_MAX }))),
					React.createElement("p", { className: "eso-hint" }, t("custom.desc")),
					customDegraded === null ? null : React.createElement("p", { className: "eso-status red", role: "alert" },
						format(t("status.error"), {}) + "：" + customDegraded),
					// Keep the source label and trigger grouped when the copy controls wrap.
					customForm === null ? React.createElement("div", { className: "eso-custom-actions" },
						React.createElement("button", {
							type: "button", className: "eso-btn",
							disabled: busy || customQuota >= CUSTOM_QUOTA_MAX,
							title: customQuota >= CUSTOM_QUOTA_MAX ? format(t("custom.limitReached"), { max: CUSTOM_QUOTA_MAX }) : undefined,
							onClick: function () {
								setCopyMenuOpen(false);
								setCustomForm({ slug: null, name: "", description: "", prompt: "", division: "", emoji: "", enabled: true, copyFrom: null });
							},
						}, t("custom.new")),
						React.createElement("div", { className: "eso-custom-copy" },
							React.createElement("div", { className: "eso-custom-source" },
								React.createElement("label", { className: "eso-custom-source-label", htmlFor: copyPickInputId }, t("custom.copyPick")),
								React.createElement(Menu, {
									className: "eso-custom-source-anchor",
									listClassName: "eso-custom-source-menu",
									open: copyMenuVisible, portal: true, autoFocus: true,
									items: copyOptions, selectedId: copyPickId,
									onClose: function () { setCopyMenuOpen(false); },
									onSelect: function (id) {
										setCopyPick(id === "" ? null : JSON.parse(id));
										setCopyMenuOpen(false);
									},
									anchor: React.createElement("button", {
										id: copyPickInputId, type: "button",
										className: "eso-input eso-custom-source-trigger",
										"aria-label": t("custom.copyPick"), "aria-haspopup": "menu", "aria-expanded": copyMenuVisible,
										disabled: busy || copyOptions.length === 1, title: copyPickLabel,
										onClick: function () { setCopyMenuOpen(!copyMenuVisible); },
									},
										React.createElement("span", { className: "eso-custom-source-value" }, copyPickLabel),
										React.createElement(IconChevronDownOutlineRegular, null)),
								})),
							React.createElement("button", {
								type: "button", className: "eso-btn", disabled: busy || copyPick == null,
								onClick: function () {
									var source = sources.find(function (item) { return item.id === copyPick.sourceId; });
									var entry = source == null || Array.isArray(source.files) === false ? null
										: source.files.find(function (item) { return item.file === copyPick.file; });
									if (source == null || entry == null) { setCopyPick(null); return; }
									openCopyForm(source, entry);
								},
							}, t("custom.copy")))) : React.createElement("form", { className: "eso-form", onSubmit: function (event) { event.preventDefault(); runSubmitCustom(); } },
						customForm.slug != null && customForm.slug !== "" ? React.createElement("div", { className: "eso-form-row" },
							React.createElement("span", { className: "eso-form-label" }, t("custom.form.slug")),
							React.createElement("span", { className: "eso-meta" }, customForm.slug)) : null,
						customForm.copyFrom != null ? React.createElement("div", { className: "eso-form-row" },
							React.createElement("span", { className: "eso-meta" }, format(t("custom.copyFrom"), { origin: customForm.copyFrom })),
							customForm.loadingContent === true ? React.createElement("span", { className: "eso-meta" }, t("custom.copyLoading")) : null,
							customForm.contentFailed === true ? React.createElement("span", { className: "eso-status red" }, t("custom.copyFailed")) : null) : null,
						React.createElement("div", { className: "eso-form-row" },
							React.createElement("label", { className: "eso-form-label" }, t("custom.form.name")),
							React.createElement("input", { className: "eso-input", type: "text", value: customForm.name, maxLength: 40, onChange: function (event) { setCustomForm(Object.assign({}, customForm, { name: event.target.value })); } })),
						React.createElement("div", { className: "eso-form-row" },
							React.createElement("label", { className: "eso-form-label" }, t("custom.form.description")),
							React.createElement("input", { className: "eso-input", type: "text", value: customForm.description, maxLength: 160, onChange: function (event) { setCustomForm(Object.assign({}, customForm, { description: event.target.value })); } })),
						React.createElement("div", { className: "eso-form" },
							React.createElement("label", { className: "eso-form-label" }, t("custom.form.prompt")),
							React.createElement("textarea", { className: "eso-textarea", value: customForm.prompt, maxLength: 20000, rows: 8, spellCheck: false, onChange: function (event) { setCustomForm(Object.assign({}, customForm, { prompt: event.target.value })); } })),
						React.createElement("div", { className: "eso-form-row" },
							React.createElement("label", { className: "eso-form-label" }, t("custom.form.division")),
							React.createElement("input", { className: "eso-input", type: "text", value: customForm.division, maxLength: 64, placeholder: "my-division", onChange: function (event) { setCustomForm(Object.assign({}, customForm, { division: event.target.value })); } })),
						React.createElement("div", { className: "eso-form-row" },
							React.createElement("label", { className: "eso-form-label" }, t("custom.form.emoji")),
							React.createElement("input", { className: "eso-input", type: "text", value: customForm.emoji, maxLength: 16, onChange: function (event) { setCustomForm(Object.assign({}, customForm, { emoji: event.target.value })); } })),
						React.createElement("div", { className: "eso-form-row" },
							React.createElement("label", { className: "eso-toggle" },
								React.createElement("input", {
									type: "checkbox", checked: customForm.enabled === true,
									onChange: function (event) { setCustomForm(Object.assign({}, customForm, { enabled: event.target.checked })); },
								}),
								React.createElement("span", null, t("custom.form.enabled")))),
						React.createElement("div", { className: "eso-modal-actions" },
							React.createElement("button", {
								type: "button", className: "eso-btn", disabled: busy,
								onClick: function () { setCustomForm(null); },
							}, t("custom.form.cancel")),
							React.createElement("button", { type: "submit", className: "eso-btn danger", disabled: busy }, t("custom.form.submit")))),
					customQuota >= CUSTOM_QUOTA_MAX && customForm === null ? React.createElement("p", { className: "eso-hint" }, format(t("custom.limitReached"), { max: CUSTOM_QUOTA_MAX })) : null,
					React.createElement("ul", { className: "eso-list" },
						customList.length === 0 ? React.createElement("li", { className: "eso-hint" }, t("custom.empty")) : customList.map(function (record) {
							var confirmingDelete = confirmDeleteSlug === record.slug;
							return React.createElement("li", { key: record.slug, className: "eso-row" },
								React.createElement("div", { className: "eso-row-main" },
									(record.emoji == null ? null : React.createElement("span", null, record.emoji)),
									React.createElement("span", { className: "eso-name" }, record.name),
									React.createElement("span", { className: "eso-badge" }, t("custom.badge")),
									record.division == null ? null : React.createElement("span", { className: "eso-badge" }, record.division),
									React.createElement("span", { className: "eso-meta" }, format(t("custom.promptLength"), { count: record.promptLength })),
									React.createElement("span", { className: "eso-dedup-file" }, record.slug)),
								React.createElement("div", { className: "eso-actions" },
									React.createElement("label", { className: "eso-toggle" },
										React.createElement("input", {
											type: "checkbox", checked: record.enabled === true, disabled: busy,
											"aria-label": format(t("sources.toggle"), { name: record.name }),
											onChange: function () { runToggleCustom(record); },
										}),
										React.createElement("span", null, t("sources.enable"))),
									React.createElement("button", {
										type: "button", className: "eso-btn", disabled: busy,
										onClick: function () { runEditCustom(record); },
									}, t("custom.edit")),
									confirmingDelete ? React.createElement("span", { className: "eso-meta" }, t("custom.deleteSoftHint")) : null,
									React.createElement("button", {
										type: "button", className: "eso-btn danger", disabled: busy,
										"aria-label": format(t("sources.removeToggle"), { name: record.name }),
										onClick: function () {
											if (!confirmingDelete) { setConfirmDeleteSlug(record.slug); return; }
											runDeleteCustom(record);
										},
										onBlur: function () { if (confirmDeleteSlug === record.slug) setConfirmDeleteSlug(null); },
									}, confirmingDelete ? t("custom.deleteConfirm") : t("custom.delete"))));
						})),
				/**
				 * T4 去重组展示（反馈②智能去重的 UI 面）：仅渲染快照 dedupGroups
				 * （启用来源中 >1 成员的组）。组内成员列来源标签，代表高亮『当前代表』，
				 * 非代表 shadowed 灰显；每组提供『设为代表』（setDedupChoice）与
				 * 『恢复默认』（clearDedupChoice）；rule 透出（中英对照/同名/混合）。
				 */
				(function () {
					var groups = Array.isArray(snapshot.dedupGroups) ? snapshot.dedupGroups : [];
					if (groups.length === 0) return null;
					return React.createElement("section", { className: "eso-section", "aria-label": t("dedup.title") },
						React.createElement("h4", { className: "eso-section-title" }, t("dedup.title")),
						React.createElement("p", { className: "eso-hint" }, t("dedup.desc")),
						groups.map(function (group) {
							var rep = group.representative;
							return React.createElement("div", { className: "eso-dedup", key: group.key },
								React.createElement("div", { className: "eso-dedup-head" },
									React.createElement("span", { className: "eso-badge" }, dedupRuleLabel(group.rule)),
									React.createElement("span", { className: "eso-spacer" }),
									React.createElement("button", {
										type: "button", className: "eso-btn", disabled: busy,
										onClick: function () {
											mutate(function () {
												return remote.clearDedupChoice(group.key, snapshot.revision);
											}, t("dedup.cleared"));
										},
									}, t("dedup.clearChoice"))),
								group.members.map(function (member) {
									var isRep = rep != null && member.sourceId === rep.sourceId && member.file === rep.file;
									return React.createElement("div", {
										className: "eso-dedup-member" + (isRep ? "" : " shadowed"),
										key: member.sourceId + "\u0000" + member.file,
									},
										React.createElement("span", { className: "eso-name" }, member.name != null && member.name !== "" ? member.name : member.file),
										React.createElement("span", { className: "eso-badge" }, sourceNameOf(member.sourceId)),
										member.title == null || member.title === "" || member.title === member.name ? null
											: React.createElement("span", { className: "eso-meta" }, member.title),
										React.createElement("span", { className: "eso-dedup-file" }, member.file),
										isRep ? React.createElement("span", { className: "eso-badge rep" }, t("dedup.representative"))
											: React.createElement("span", { className: "eso-badge" }, t("dedup.shadowed")),
										isRep ? null : React.createElement("button", {
											type: "button", className: "eso-btn", disabled: busy,
											"aria-label": format(t("dedup.setChoice"), { name: member.name != null && member.name !== "" ? member.name : member.file }),
											onClick: function () {
												mutate(function () {
													return remote.setDedupChoice(group.key, member.sourceId, snapshot.revision);
												}, t("dedup.done"));
											},
										}, t("dedup.setChoice")));
								}));
						}));
				})(),
				React.createElement("section", { className: "eso-section", "aria-label": t("mirrors.title") },
					React.createElement("h4", { className: "eso-section-title" }, t("mirrors.title")),
					React.createElement("p", { className: "eso-hint" }, t("mirrors.desc"), " ",
						format(t("mirrors.default"), { list: DEFAULT_MIRROR_PREFIXES.join(" → ") })),
					React.createElement("textarea", {
						className: "eso-textarea", value: mirrorText === null ? "" : mirrorText,
						onChange: function (event) { setMirrorText(event.target.value); },
						spellCheck: false,
					}),
					React.createElement("div", null,
						React.createElement("button", {
							type: "button", className: "eso-btn", disabled: busy,
							onClick: function () {
								var list = parseMirrorPrefixes(mirrorText === null ? "" : mirrorText);
								if (!mirrorValid(list)) {
									setError(t("mirrors.invalid"));
									return;
								}
								mutate(function () {
									return remote.setMirrorPrefixes(list, snapshot.revision);
								}, t("mirrors.saved"));
							},
						}, t("mirrors.save")))),
				React.createElement("section", { className: "eso-section", "aria-label": t("add.title") },
					React.createElement("h4", { className: "eso-section-title" }, t("add.title")),
					React.createElement("div", { className: "eso-add" },
						React.createElement("input", {
							className: "eso-input", type: "text", value: addUrl, placeholder: t("add.placeholder"),
							onChange: function (event) { setAddUrl(event.target.value); },
							onKeyDown: function (event) {
								if (event.key !== "Enter") return;
								var value = addUrl.trim();
								if (!looksLikeSourceUrl(value)) { setError(t("add.invalid")); return; }
								mutate(function () {
									return remote.addSource({ url: value, name: "" }, snapshot.revision);
								}, t("add.success"));
								setAddUrl("");
							},
						}),
						React.createElement("button", {
							type: "button", className: "eso-btn", disabled: busy,
							onClick: function () {
								var value = addUrl.trim();
								if (!looksLikeSourceUrl(value)) { setError(t("add.invalid")); return; }
								mutate(function () {
									return remote.addSource({ url: value, name: "" }, snapshot.revision);
								}, t("add.success"));
								setAddUrl("");
							},
						}, t("add.submit")))),
				ackDialog,
				scanDialog,
				recDialog,
				React.createElement("p", { className: "eso-notice", "aria-live": "polite" }, notice)));
		}
		//#endregion

		//#region 输入框专家选择器（slot conversation.input.left）
		/**
		 * 输入框工具行里的「专家」芯片：为当前会话指定若干专家或一个已保存的团队，
		 * 之后该会话的任务由主代理直接委派给他们（host 把选择渲染成运行时上下文，
		 * 见 lib/teams.js），不必每条消息都写「召唤某专家」。选择按会话保存；
		 * 团队全局保存（≤ maxTeams 个，每队 ≤ maxMembers 位——summon_experts 的上限）。
		 */
		var COMPOSER_SLOT_ID = "expert-composer";
		/** 列表单次渲染上限：超出时提示用关键词收窄，万级花名册也不拖慢浮层。 */
		var COMPOSER_RENDER_CAP = 200;
		var POPOVER_WIDTH = 380;
		var POPOVER_MAX_HEIGHT = 520;
		var POPOVER_GAP = 6;
		var POPOVER_MARGIN = 12;
		/** 向上展开的判定：上方够这个高度就向上，否则取上下更宽裕的一侧（新会话页输入框居中）。 */
		var POPOVER_ROOMY_HEIGHT = 400;
		/** 桌面端顶部浮层安全区的典型值（标题栏 + 20px），仅用于上面的判定估算。 */
		var POPOVER_TOP_ESTIMATE = 52;
		var CUSTOM_SOURCE_ID = "custom";
		var CJK_RE = /[\u2e80-\u9fff\uf900-\ufaff]/;
		var COMPOSER_ERROR_KEYS = ["invalid", "duplicate", "limit", "conflict", "missing"];
		var EMPTY_SELECTION = { teamId: null, experts: [] };

		/** 14px 描边图标（24 栅格；字符串=path d，三元数组=circle cx/cy/r），随 currentColor 着色。 */
		function strokeIcon(shapes) {
			return React.createElement("svg", {
				viewBox: "0 0 24 24", width: 14, height: 14, fill: "none", stroke: "currentColor",
				strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true, focusable: "false",
			}, shapes.map(function (shape, index) {
				return typeof shape === "string"
					? React.createElement("path", { key: index, d: shape })
					: React.createElement("circle", { key: index, cx: shape[0], cy: shape[1], r: shape[2] });
			}));
		}
		var ICON_EXPERTS = [[9, 7, 4], "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2", "M22 21v-2a4 4 0 0 0-3-3.87", "M16 3.13a4 4 0 0 1 0 7.75"];
		var ICON_CHEVRON = ["m6 9 6 6 6-6"];
		var ICON_CHECK = ["M20 6 9 17l-5-5"];
		var ICON_CLOSE = ["M18 6 6 18", "m6 6 12 12"];
		var ICON_SEARCH = [[11, 11, 8], "m21 21-4.3-4.3"];
		var ICON_BACK = ["m12 19-7-7 7-7", "M19 12H5"];
		var ICON_EDIT = ["M12 20h9", "M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4Z"];
		var ICON_TRASH = ["M3 6h18", "M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6", "M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"];
		var ICON_PLUS = ["M5 12h14", "M12 5v14"];

		function refKeyOf(ref) { return ref.source + "/" + ref.file; }
		function toRef(member) { return { source: member.source, file: member.file }; }
		/** 专家显示名：中文界面取 name/title 中的中文一方（内置专家 name 是英文 slug、
		 *  title 是中文；中文来源包 name 即中文名），其余界面取 name。 */
		function expertLabel(expert, zhUi) {
			var name = expert.name || "";
			var title = expert.title || "";
			if (zhUi) {
				if (name !== "" && CJK_RE.test(name)) return name;
				if (title !== "" && CJK_RE.test(title)) return title;
			}
			return name || title || expert.file;
		}
		/** 次要说明：name/title 中未用作显示名的一方（没有则为空串）。 */
		function expertSubLabel(expert, primary) {
			var title = expert.title || "";
			var name = expert.name || "";
			if (title !== "" && title !== primary) return title;
			if (name !== "" && name !== primary) return name;
			return "";
		}
		function sourceLabel(t, expert) {
			if (expert.source === BUILTIN_SOURCE_ID) return t("composer.source.core");
			if (expert.source === CUSTOM_SOURCE_ID) return t("composer.source.custom");
			return expert.sourceName || expert.source;
		}
		function expertMatches(expert, needle) {
			if (needle === "") return true;
			var fields = [expert.name, expert.title, expert.sourceName, expert.source, expert.file];
			for (var index = 0; index < fields.length; index++) {
				var field = fields[index];
				if (typeof field === "string" && field.toLowerCase().indexOf(needle) >= 0) return true;
			}
			return false;
		}
		/** host 团队错误只认 message 前缀 `key:`（lib/teams.js teamError），不做正文词匹配：
		 *  传输层报错里的 "missing"/"invalid" 不应被误译成团队错误。 */
		function composerErrorText(t, cause) {
			var text = messageOf(cause);
			for (var index = 0; index < COMPOSER_ERROR_KEYS.length; index++) {
				var key = COMPOSER_ERROR_KEYS[index];
				if (text.slice(0, key.length + 1) === key + ":") return t("composer.err." + key);
			}
			return text;
		}
		function findTeam(teams, teamId) {
			for (var index = 0; index < teams.length; index++) {
				if (teams[index].id === teamId) return teams[index];
			}
			return null;
		}
		/**
		 * 浮层定位（视口坐标，fixed）：默认向上展开（输入框通常贴底）；上方不足且下方
		 * 更宽裕时向下。高度上限交给 CSS 计算，向上时避开宿主标题栏的浮层安全区
		 * （--dsh-frame-overlay-top，桌面端标题栏是拖拽区，盖上去的部分点不到）。
		 */
		function placePopover(anchor) {
			var rect = anchor.getBoundingClientRect();
			var viewportWidth = window.innerWidth;
			var viewportHeight = window.innerHeight;
			var width = Math.min(POPOVER_WIDTH, viewportWidth - POPOVER_MARGIN * 2);
			var left = Math.max(POPOVER_MARGIN, Math.min(rect.left, viewportWidth - width - POPOVER_MARGIN));
			// 上方可用高度按桌面端安全区的典型值估算（实际上限由下面的 CSS 表达式精确给出）。
			var above = rect.top - POPOVER_GAP - POPOVER_TOP_ESTIMATE;
			var below = viewportHeight - rect.bottom - POPOVER_GAP - POPOVER_MARGIN;
			if (above >= POPOVER_ROOMY_HEIGHT || above >= below) {
				var bottom = Math.round(viewportHeight - rect.top + POPOVER_GAP);
				return {
					left: Math.round(left), width: width, bottom: bottom,
					maxHeight: "min(" + POPOVER_MAX_HEIGHT + "px, calc(100vh - " + bottom + "px - max(" + POPOVER_MARGIN + "px, var(--dsh-frame-overlay-top, " + POPOVER_MARGIN + "px))))",
				};
			}
			var top = Math.round(rect.bottom + POPOVER_GAP);
			return {
				left: Math.round(left), width: width, top: top,
				maxHeight: "min(" + POPOVER_MAX_HEIGHT + "px, calc(100vh - " + top + "px - " + POPOVER_MARGIN + "px))",
			};
		}
		/** 浮层经 portal 挂到 body，但 React 合成事件仍沿组件树冒泡到输入框卡片
		 *  （其点击/粘贴/快捷键处理会抢焦点或把文本写进输入框），在浮层根部截断。 */
		function stopBubble(event) { event.stopPropagation(); }
		var POPOVER_EVENT_GUARDS = {
			onMouseDown: stopBubble, onMouseUp: stopBubble, onClick: stopBubble, onDoubleClick: stopBubble,
			onPointerDown: stopBubble, onPointerUp: stopBubble, onKeyDown: stopBubble, onKeyUp: stopBubble,
			onPaste: stopBubble, onCopy: stopBubble, onCut: stopBubble, onDrop: stopBubble, onDragOver: stopBubble,
			onContextMenu: stopBubble, onWheel: stopBubble,
		};

		/** 已选成员的可移除标签行；不可用成员划线标注（仍可移除）。 */
		function MemberChips(props) {
			var t = props.t;
			if (props.members.length === 0) return null;
			return React.createElement("div", { className: "eso-members" }, props.members.map(function (member) {
				var label = expertLabel(member, props.zhUi);
				return React.createElement("span", {
					key: refKeyOf(member),
					className: "eso-member" + (member.available ? "" : " off"),
					title: member.available ? label : label + " · " + t("composer.unavailable"),
				},
					React.createElement("span", { className: "eso-member-label" }, label),
					React.createElement("button", {
						type: "button", className: "eso-icon-btn", disabled: props.disabled,
						"aria-label": format(t("composer.editor.remove"), { name: label }),
						onClick: function () { props.onRemove(member); },
					}, strokeIcon(ICON_CLOSE)));
			}));
		}

		/** 搜索框 + 按来源分组的多选专家列表（专家页与团队编辑器共用）。 */
		function ExpertPickList(props) {
			var t = props.t;
			var zhUi = props.zhUi;
			var needle = props.query.trim().toLowerCase();
			var selectedKeys = {};
			props.selected.forEach(function (member) { selectedKeys[refKeyOf(member)] = true; });
			var full = props.selected.length >= props.max;
			var rows = [];
			var matched = 0;
			var shown = 0;
			var lastSource = null;
			(props.experts || []).forEach(function (expert) {
				if (!expertMatches(expert, needle)) return;
				matched += 1;
				if (shown >= COMPOSER_RENDER_CAP) return;
				shown += 1;
				if (expert.source !== lastSource) {
					lastSource = expert.source;
					rows.push(React.createElement("div", { key: "group:" + expert.source, className: "eso-pop-group", role: "presentation" }, sourceLabel(t, expert)));
				}
				var key = refKeyOf(expert);
				var checked = selectedKeys[key] === true;
				var primary = expertLabel(expert, zhUi);
				var sub = expertSubLabel(expert, primary);
				rows.push(React.createElement("button", {
					key: key, type: "button", role: "option", "aria-selected": checked,
					className: "eso-opt" + (checked ? " checked" : ""),
					disabled: props.disabled || (!checked && full),
					title: sub !== "" ? primary + " · " + sub : primary,
					onClick: function () { props.onToggle(expert); },
				},
					React.createElement("span", { className: "eso-opt-box", "aria-hidden": true }, checked ? strokeIcon(ICON_CHECK) : null),
					React.createElement("span", { className: "eso-opt-label" }, primary),
					sub !== "" ? React.createElement("span", { className: "eso-opt-sub" }, sub) : null));
			});
			var body;
			if (props.experts == null) {
				body = props.loadError != null
					? React.createElement("div", { className: "eso-pop-empty", role: "alert" },
						props.loadError, " ",
						React.createElement("button", { type: "button", className: "eso-pop-btn", onClick: props.onRetry }, t("composer.retry")))
					: React.createElement("p", { className: "eso-pop-empty" }, t("composer.loading"));
			} else if (props.experts.length === 0) {
				body = React.createElement("p", { className: "eso-pop-empty" }, t("composer.empty"));
			} else if (matched === 0) {
				body = React.createElement("p", { className: "eso-pop-empty" }, t("composer.noMatch"));
			} else {
				body = React.createElement(React.Fragment, null,
					rows,
					matched > shown ? React.createElement("p", { className: "eso-pop-empty" }, format(t("composer.more"), { count: shown })) : null);
			}
			return React.createElement(React.Fragment, null,
				React.createElement("label", { className: "eso-pop-search" },
					strokeIcon(ICON_SEARCH),
					React.createElement("input", {
						ref: props.inputRef, type: "text", value: props.query, spellCheck: false, autoComplete: "off",
						placeholder: t("composer.search"), "aria-label": t("composer.search"),
						onChange: function (event) { props.onQuery(event.target.value); },
					})),
				React.createElement("div", {
					className: "eso-pop-body", role: "listbox", "aria-multiselectable": true, "aria-label": t("composer.tab.experts"),
				}, body));
		}

		/**
		 * 输入框「专家」芯片 + 浮层。
		 * @param props t 为宿主按 locale: NS 注入的翻译函数；sessionId 为芯片所在会话；
		 *        remote 为挂载后的 `remote.expertSources`；isZh() 读取当前界面语言。
		 */
		function ExpertComposerChip(props) {
			var t = props.t;
			var remote = props.remote;
			var sessionId = props.sessionId;
			var zhUi = props.isZh();
			/** ComposerState（null=尚未读到；芯片按「未指定」渲染）。 */
			var dataState = React.useState(null);
			var data = dataState[0];
			var setData = dataState[1];
			/** 可选专家名单：只有 withCatalog 读取才带，写操作的返回不带，故单独保留。 */
			var catalogState = React.useState(null);
			var catalog = catalogState[0];
			var setCatalog = catalogState[1];
			var openState = React.useState(false);
			var open = openState[0];
			var setOpen = openState[1];
			var tabState = React.useState("experts");
			var tab = tabState[0];
			var setTab = tabState[1];
			var queryState = React.useState("");
			var query = queryState[0];
			var setQuery = queryState[1];
			/** 团队编辑器（null=收起）：{id|null, name, description, members[], query, problem}。 */
			var editorState = React.useState(null);
			var editor = editorState[0];
			var setEditor = editorState[1];
			var errorState = React.useState(null);
			var error = errorState[0];
			var setError = errorState[1];
			var loadErrorState = React.useState(null);
			var loadError = loadErrorState[0];
			var setLoadError = loadErrorState[1];
			var busyState = React.useState(false);
			var busy = busyState[0];
			var setBusy = busyState[1];
			var confirmDeleteState = React.useState(null);
			var confirmDeleteId = confirmDeleteState[0];
			var setConfirmDeleteId = confirmDeleteState[1];
			var placeState = React.useState(null);
			var place = placeState[0];
			var setPlace = placeState[1];
			var chipRef = React.useRef(null);
			var popRef = React.useRef(null);
			var searchRef = React.useRef(null);
			var nameRef = React.useRef(null);
			/** 请求序号：只采纳最新一次请求的返回（连点勾选时旧返回不回滚界面）。 */
			var seqRef = React.useRef(0);
			var aliveRef = React.useRef(true);
			var editorOpenRef = React.useRef(false);
			editorOpenRef.current = editor != null;

			var accept = function (next) {
				setData(next);
				if (next.catalog) setCatalog(next.experts);
			};

			React.useEffect(function () {
				aliveRef.current = true;
				return function () { aliveRef.current = false; };
			}, []);

			// 会话切换：收起浮层并读取该会话的选择（轻量读取，不带名单）。
			React.useEffect(function () {
				var seq = ++seqRef.current;
				setData(null);
				setOpen(false);
				setEditor(null);
				setError(null);
				setLoadError(null);
				setConfirmDeleteId(null);
				void remote.getComposerState(sessionId, false).then(function (result) {
					if (aliveRef.current && seq === seqRef.current) accept(unwrap(result));
				}).catch(function () {
					// 芯片保持「未指定」；打开浮层时会重读并在浮层内报告错误。
				});
			}, [remote, sessionId]);

			/** 带名单的完整读取（打开浮层 / 重试 / 写失败后的对账）。 */
			var load = function (keepError) {
				var seq = ++seqRef.current;
				if (!keepError) setError(null);
				setLoadError(null);
				void remote.getComposerState(sessionId, true).then(function (result) {
					if (aliveRef.current && seq === seqRef.current) accept(unwrap(result));
				}).catch(function (cause) {
					if (aliveRef.current && seq === seqRef.current) setLoadError(messageOf(cause));
				});
			};

			var close = function (refocus) {
				setOpen(false);
				setEditor(null);
				setConfirmDeleteId(null);
				setError(null);
				if (refocus && chipRef.current != null) chipRef.current.focus();
			};
			var closeRef = React.useRef(close);
			closeRef.current = close;

			// 打开期间：定位跟随视口变化；点击浮层与芯片之外收起；Esc 先退出编辑器再收起。
			React.useEffect(function () {
				if (!open) return undefined;
				var reposition = function () {
					if (chipRef.current != null) setPlace(placePopover(chipRef.current));
				};
				var onPointer = function (event) {
					var target = event.target;
					if (popRef.current != null && popRef.current.contains(target)) return;
					if (chipRef.current != null && chipRef.current.contains(target)) return;
					closeRef.current(false);
				};
				var onKey = function (event) {
					if (event.key !== "Escape" || event.isComposing) return;
					event.preventDefault();
					event.stopPropagation();
					if (editorOpenRef.current) { setEditor(null); setError(null); return; }
					closeRef.current(true);
				};
				reposition();
				window.addEventListener("resize", reposition);
				window.addEventListener("scroll", reposition, true);
				document.addEventListener("mousedown", onPointer, true);
				document.addEventListener("keydown", onKey, true);
				return function () {
					window.removeEventListener("resize", reposition);
					window.removeEventListener("scroll", reposition, true);
					document.removeEventListener("mousedown", onPointer, true);
					document.removeEventListener("keydown", onKey, true);
				};
			}, [open]);

			// 打开 / 切页 / 进出编辑器后把焦点放到当前视图的第一个输入框。
			var editing = editor != null;
			React.useEffect(function () {
				if (!open || place == null) return;
				var target = editing ? nameRef.current : searchRef.current;
				if (target != null) target.focus();
			}, [open, tab, editing, place == null]);

			var teams = data != null ? data.teams : [];
			var maxMembers = data != null ? data.maxMembers : 8;
			var maxTeams = data != null ? data.maxTeams : 50;
			var selection = data != null ? data.selection : EMPTY_SELECTION;
			var selectedTeam = selection.teamId != null ? findTeam(teams, selection.teamId) : null;
			var activeMembers = selectedTeam != null ? selectedTeam.members : selection.experts;
			var usableMembers = activeMembers.filter(function (member) { return member.available; });
			var unavailableCount = activeMembers.length - usableMembers.length;
			var hasSelection = selectedTeam != null || activeMembers.length > 0;

			var chipText = t("composer.chip");
			var active = false;
			if (selectedTeam != null) {
				chipText = selectedTeam.name;
				active = true;
			} else if (usableMembers.length === 1) {
				chipText = expertLabel(usableMembers[0], zhUi);
				active = true;
			} else if (usableMembers.length > 1) {
				chipText = format(t("composer.chipCount"), { count: usableMembers.length });
				active = true;
			}
			var chipAria = active ? format(t("composer.chipAria"), { name: chipText }) : t("composer.chipAriaNone");

			/** 写入本会话的选择：先乐观更新界面，返回后以 host 真相为准；失败则报错并对账。 */
			var applySelection = function (members, teamId) {
				if (data == null || busy) return;
				var seq = ++seqRef.current;
				setError(null);
				setData(Object.assign({}, data, { selection: { teamId: teamId, experts: teamId != null ? [] : members } }));
				void remote.setSessionSelection(sessionId, { teamId: teamId, experts: teamId != null ? [] : members.map(toRef) }).then(function (result) {
					var next = unwrap(result);
					if (aliveRef.current && seq === seqRef.current) accept(next);
				}).catch(function (cause) {
					if (!aliveRef.current || seq !== seqRef.current) return;
					setError(composerErrorText(t, cause));
					load(true);
				});
			};
			/** 勾选/取消一位专家。已选团队时以团队成员为起点转为临时组合；不可用成员不带入（host 拒收）。 */
			var toggleExpert = function (expert) {
				var key = refKeyOf(expert);
				var exists = usableMembers.some(function (member) { return refKeyOf(member) === key; });
				if (!exists && usableMembers.length >= maxMembers) return;
				var next = exists
					? usableMembers.filter(function (member) { return refKeyOf(member) !== key; })
					: usableMembers.concat([{ source: expert.source, file: expert.file, name: expert.name, title: expert.title, available: true }]);
				applySelection(next, null);
			};
			var toggleTeam = function (team) {
				setConfirmDeleteId(null);
				if (selection.teamId === team.id) applySelection([], null);
				else applySelection([], team.id);
			};

			var openEditor = function (team, seedMembers) {
				setConfirmDeleteId(null);
				setError(null);
				if (team == null && teams.length >= maxTeams) {
					setError(format(t("composer.team.limit"), { max: maxTeams }));
					return;
				}
				setEditor({
					id: team != null ? team.id : null,
					name: team != null ? team.name : "",
					description: team != null ? team.description : "",
					members: (team != null ? team.members : seedMembers).slice(),
					query: "",
					problem: null,
				});
			};
			var patchEditor = function (patch) {
				setEditor(function (current) { return current == null ? current : Object.assign({}, current, patch); });
			};
			var toggleEditorMember = function (expert) {
				setEditor(function (current) {
					if (current == null) return current;
					var key = refKeyOf(expert);
					var exists = current.members.some(function (member) { return refKeyOf(member) === key; });
					if (!exists && current.members.length >= maxMembers) return current;
					var members = exists
						? current.members.filter(function (member) { return refKeyOf(member) !== key; })
						: current.members.concat([{ source: expert.source, file: expert.file, name: expert.name, title: expert.title, available: true }]);
					return Object.assign({}, current, { members: members, problem: null });
				});
			};
			var saveEditor = function () {
				if (editor == null || data == null || busy) return;
				var name = editor.name.trim();
				if (name === "") { patchEditor({ problem: "needName" }); return; }
				if (editor.members.length === 0) { patchEditor({ problem: "needMembers" }); return; }
				var input = { name: name, description: editor.description.trim(), members: editor.members.map(toRef) };
				if (editor.id != null) input.id = editor.id;
				var creating = editor.id == null;
				var knownIds = teams.map(function (team) { return team.id; });
				++seqRef.current;
				setBusy(true);
				setError(null);
				void remote.saveTeam(input, data.revision, sessionId).then(function (result) {
					var saved = unwrap(result);
					if (!creating) return saved;
					var created = saved.teams.filter(function (team) { return knownIds.indexOf(team.id) < 0; })[0];
					if (created == null) return saved;
					// 刚建好的团队就是本会话要用的团队：顺手选中，省一次点击。选中失败不影响
					// 已保存的团队——退回保存后的状态，用户在团队页点一下即可。
					return remote.setSessionSelection(sessionId, { teamId: created.id, experts: [] }).then(function (selected) {
						return selected != null && selected.ok === true ? selected.value : saved;
					}, function () { return saved; });
				}).then(function (next) {
					if (!aliveRef.current) return;
					accept(next);
					setEditor(null);
					setTab("teams");
				}).catch(function (cause) {
					if (!aliveRef.current) return;
					setError(composerErrorText(t, cause));
					load(true);
				}).then(function () {
					if (aliveRef.current) setBusy(false);
				});
			};
			var deleteTeam = function (team) {
				if (data == null || busy) return;
				if (confirmDeleteId !== team.id) { setConfirmDeleteId(team.id); return; }
				++seqRef.current;
				setBusy(true);
				setError(null);
				void remote.deleteTeam(team.id, data.revision, sessionId).then(function (result) {
					var next = unwrap(result);
					if (aliveRef.current) accept(next);
				}).catch(function (cause) {
					if (!aliveRef.current) return;
					setError(composerErrorText(t, cause));
					load(true);
				}).then(function () {
					if (!aliveRef.current) return;
					setConfirmDeleteId(null);
					setBusy(false);
				});
			};

			var chip = React.createElement("button", {
				ref: chipRef, type: "button",
				className: "eso-chip" + (active ? " active" : ""),
				"aria-label": chipAria, title: chipAria, "aria-haspopup": "dialog", "aria-expanded": open,
				onClick: function () {
					if (open) { close(false); return; }
					setPlace(chipRef.current != null ? placePopover(chipRef.current) : null);
					setQuery("");
					setOpen(true);
					load(false);
				},
			},
				React.createElement("span", { className: "eso-chip-icon", "aria-hidden": true }, strokeIcon(ICON_EXPERTS)),
				React.createElement("span", { className: "eso-chip-label" }, chipText),
				React.createElement("span", { className: "eso-chip-chevron" + (open ? " open" : ""), "aria-hidden": true }, strokeIcon(ICON_CHEVRON)));
			if (!open || place == null) return chip;

			var errorNode = error != null
				? React.createElement("p", { className: "eso-pop-error", role: "alert" }, error)
				: null;
			var content;
			if (editor != null) {
				var problemText = editor.problem != null ? t("composer.editor." + editor.problem) : null;
				content = React.createElement(React.Fragment, null,
					React.createElement("div", { className: "eso-pop-head" },
						React.createElement("button", {
							type: "button", className: "eso-icon-btn", "aria-label": t("composer.editor.cancel"), disabled: busy,
							onClick: function () { setEditor(null); setError(null); },
						}, strokeIcon(ICON_BACK)),
						React.createElement("h2", { className: "eso-pop-title" }, t(editor.id != null ? "composer.editor.titleEdit" : "composer.editor.titleNew"))),
					// 表单 + 成员 + 名单整体滚动、底栏固定：浮层再矮，保存按钮也始终可见。
					React.createElement("div", { className: "eso-pop-scroll" },
						React.createElement("div", { className: "eso-pop-form" },
							React.createElement("label", { className: "eso-pop-field" },
								t("composer.editor.name"),
								React.createElement("input", {
									ref: nameRef, type: "text", className: "eso-pop-input", value: editor.name, maxLength: 40,
									disabled: busy, spellCheck: false, autoComplete: "off", placeholder: t("composer.editor.namePlaceholder"),
									onChange: function (event) { patchEditor({ name: event.target.value, problem: null }); },
								})),
							React.createElement("label", { className: "eso-pop-field" },
								t("composer.editor.description"),
								React.createElement("textarea", {
									className: "eso-pop-input", value: editor.description, maxLength: 500, rows: 2,
									disabled: busy, placeholder: t("composer.editor.descriptionPlaceholder"),
									onChange: function (event) { patchEditor({ description: event.target.value }); },
								}))),
						React.createElement("p", { className: "eso-pop-fieldtitle" },
							format(t("composer.editor.members"), { count: editor.members.length, max: maxMembers }),
							editor.members.length === 0 ? " · " + t("composer.editor.membersEmpty") : ""),
						React.createElement(MemberChips, {
							t: t, zhUi: zhUi, members: editor.members, disabled: busy,
							onRemove: function (member) { toggleEditorMember(member); },
						}),
						problemText != null ? React.createElement("p", { className: "eso-pop-error", role: "alert" }, problemText) : errorNode,
						React.createElement(ExpertPickList, {
							t: t, zhUi: zhUi, experts: catalog, selected: editor.members, max: maxMembers, disabled: busy,
							query: editor.query, onQuery: function (value) { patchEditor({ query: value }); },
							onToggle: toggleEditorMember, loadError: loadError, onRetry: function () { load(false); },
						})),
					React.createElement("div", { className: "eso-pop-foot" },
						React.createElement("span", { className: "eso-pop-count" }),
						React.createElement("button", {
							type: "button", className: "eso-pop-btn", disabled: busy,
							onClick: function () { setEditor(null); setError(null); },
						}, t("composer.editor.cancel")),
						React.createElement("button", {
							type: "button", className: "eso-pop-btn primary", disabled: busy || data == null, onClick: saveEditor,
						}, t("composer.editor.save"))));
			} else {
				var statusText = selectedTeam != null
					? format(t("composer.status.team"), { name: selectedTeam.name, count: usableMembers.length })
					: usableMembers.length > 0
						? format(t("composer.status.experts"), { count: usableMembers.length })
						: t("composer.status.none");
				if (unavailableCount > 0) statusText += " " + format(t("composer.status.unavailable"), { count: unavailableCount });
				var panel;
				if (tab === "teams") {
					var teamRows = teams.map(function (team) {
						var checked = selection.teamId === team.id;
						var names = team.members.map(function (member) { return expertLabel(member, zhUi); }).join(zhUi ? "、" : ", ");
						var meta = format(t("composer.team.members"), { count: team.members.length, names: names });
						return React.createElement("div", { key: team.id, className: "eso-team" },
							React.createElement("button", {
								type: "button", role: "option", "aria-selected": checked,
								className: "eso-opt" + (checked ? " checked" : ""), disabled: busy,
								"aria-label": format(t("composer.team.use"), { name: team.name }),
								title: team.description !== "" ? team.description : meta,
								onClick: function () { toggleTeam(team); },
							},
								React.createElement("span", { className: "eso-opt-box round", "aria-hidden": true }, checked ? strokeIcon(ICON_CHECK) : null),
								React.createElement("span", { className: "eso-team-text" },
									React.createElement("span", { className: "eso-team-name" }, team.name),
									React.createElement("span", { className: "eso-team-meta" }, meta))),
							React.createElement("span", { className: "eso-team-actions" },
								confirmDeleteId === team.id
									? React.createElement("button", {
										type: "button", className: "eso-pop-btn danger", disabled: busy,
										onClick: function () { deleteTeam(team); },
									}, t("composer.team.deleteConfirm"))
									: React.createElement(React.Fragment, null,
										React.createElement("button", {
											type: "button", className: "eso-icon-btn", disabled: busy,
											"aria-label": t("composer.team.edit") + " " + team.name, title: t("composer.team.edit"),
											onClick: function () { openEditor(team, []); },
										}, strokeIcon(ICON_EDIT)),
										React.createElement("button", {
											type: "button", className: "eso-icon-btn", disabled: busy,
											"aria-label": t("composer.team.delete") + " " + team.name, title: t("composer.team.delete"),
											onClick: function () { deleteTeam(team); },
										}, strokeIcon(ICON_TRASH)))));
					});
					panel = React.createElement(React.Fragment, null,
						React.createElement("div", { className: "eso-pop-body", role: "listbox", "aria-label": t("composer.tab.teams") },
							data == null
								? (loadError != null
									? React.createElement("div", { className: "eso-pop-empty", role: "alert" },
										loadError, " ",
										React.createElement("button", { type: "button", className: "eso-pop-btn", onClick: function () { load(false); } }, t("composer.retry")))
									: React.createElement("p", { className: "eso-pop-empty" }, t("composer.loading")))
								: teams.length === 0
									? React.createElement("p", { className: "eso-pop-empty" }, t("composer.team.empty"))
									: teamRows),
						React.createElement("div", { className: "eso-pop-foot" },
							React.createElement("span", { className: "eso-pop-count" }),
							React.createElement("button", {
								type: "button", className: "eso-pop-btn", disabled: busy || !hasSelection,
								onClick: function () { applySelection([], null); },
							}, t("composer.clear")),
							React.createElement("button", {
								type: "button", className: "eso-pop-btn primary", disabled: busy || data == null,
								onClick: function () { openEditor(null, []); },
							}, strokeIcon(ICON_PLUS), t("composer.team.new"))));
				} else {
					panel = React.createElement(React.Fragment, null,
						React.createElement(MemberChips, {
							t: t, zhUi: zhUi, members: activeMembers, disabled: busy || data == null,
							onRemove: function (member) {
								// 移除任一成员（含不可用成员）都落为只含可用成员的临时组合。
								var key = refKeyOf(member);
								applySelection(usableMembers.filter(function (item) { return refKeyOf(item) !== key; }), null);
							},
						}),
						React.createElement(ExpertPickList, {
							t: t, zhUi: zhUi, experts: data == null ? null : catalog, selected: usableMembers, max: maxMembers, disabled: busy,
							query: query, onQuery: setQuery, onToggle: toggleExpert, inputRef: searchRef,
							loadError: loadError, onRetry: function () { load(false); },
						}),
						React.createElement("div", { className: "eso-pop-foot" },
							React.createElement("span", { className: "eso-pop-count" },
								usableMembers.length >= maxMembers
									? format(t("composer.limit"), { max: maxMembers })
									: format(t("composer.selected"), { count: usableMembers.length, max: maxMembers })),
							React.createElement("button", {
								type: "button", className: "eso-pop-btn", disabled: busy || !hasSelection,
								onClick: function () { applySelection([], null); },
							}, t("composer.clear")),
							React.createElement("button", {
								type: "button", className: "eso-pop-btn", disabled: busy || usableMembers.length === 0,
								onClick: function () { openEditor(null, usableMembers); },
							}, t("composer.saveAsTeam"))));
				}
				content = React.createElement(React.Fragment, null,
					React.createElement("div", { className: "eso-pop-head" },
						React.createElement("div", { className: "eso-tabs", role: "tablist", "aria-label": t("composer.title") },
							["experts", "teams"].map(function (id) {
								return React.createElement("button", {
									key: id, type: "button", role: "tab", className: "eso-tab", "aria-selected": tab === id,
									onClick: function () { setTab(id); setConfirmDeleteId(null); setError(null); },
								}, t("composer.tab." + id) + (id === "teams" && teams.length > 0 ? " " + teams.length : ""));
							})),
						React.createElement("button", {
							type: "button", className: "eso-icon-btn", "aria-label": t("composer.close"), title: t("composer.close"),
							onClick: function () { close(true); },
						}, strokeIcon(ICON_CLOSE))),
					React.createElement("p", { className: "eso-pop-status", "aria-live": "polite" }, statusText),
					errorNode,
					panel);
			}

			var style = { left: place.left, width: place.width, maxHeight: place.maxHeight };
			if (place.bottom != null) style.bottom = place.bottom;
			else style.top = place.top;
			var popover = React.createElement("div", Object.assign({
				ref: popRef, className: "eso-pop", role: "dialog", "aria-label": t("composer.title"), style: style,
			}, POPOVER_EVENT_GUARDS), content);
			return React.createElement(React.Fragment, null,
				chip,
				createPortal != null && typeof document !== "undefined" && document.body != null
					? createPortal(popover, document.body)
					: popover);
		}
		//#endregion

		/** The shared staged form addresses scalar fields. Map its budget field to the nested Host path on read and write. */
		function expertSettingsScope(scope) {
			function fields(layer) {
				if (layer == null) return undefined;
				var result = {};
				if (Object.hasOwn(layer, "autoClaim")) result.autoClaim = layer.autoClaim;
				if (layer.expertTools && Object.hasOwn(layer.expertTools, "maxResultBytes")) result.maxResultBytes = layer.expertTools.maxResultBytes;
				return result;
			}
			var previous, projected;
			return {
				subscribe: function (listener) { return scope.subscribe(listener); },
				getSnapshot: function () {
					var state = scope.getSnapshot();
					if (state !== previous) {
						previous = state;
						projected = { ...state, value: fields(state.value), user: fields(state.user), base: fields(state.base) };
					}
					return projected;
				},
				mutate: function (ops, revision) {
					return scope.mutate(ops.map(op => op.path[0] === "maxResultBytes" ? { ...op, path: ["expertTools", "maxResultBytes"] } : op), revision);
				},
			};
		}

		function registerExpertSettings(owner) {
			var forms = owner.configForms;
			if (typeof forms.whileServed !== "function") return;
			owner.effect(() => forms.whileServed([DEPLOY_ROW], () => owner.slots.inject("plugins.row.config", function () {
				var ui = require("@deepseek-ai/dsh-client-ui-primitives");
				var bytes = ui.settingsNumberField("maxResultBytes");
				var model = new ui.SettingsFormModel(expertSettingsScope(forms.get(DEPLOY_ROW)), [
					{ field: "autoClaim", format: String, parse: text => ({ kind: "set", value: text === "true" }) },
					{ ...bytes, parse: function (text) {
						var write = bytes.parse(text);
						if (write?.kind !== "set") return write;
						return Number.isInteger(write.value) && write.value >= 4096 ? write : undefined;
					} },
				]);
				var snapshot = model.bind(() => ({ ...model.shell(), claim: model.field("autoClaim"), budget: model.field("maxResultBytes") }));
				var face = { ...model.actions(), hooks: { expertConfig: snapshot } };
				var off = owner.slots.register({ name: "plugins.row.config", key: PLUGIN_ID + "#" + DEPLOY_ROW, locale: NS,
					inject: () => face }, function ExpertConfig(props) {
					var t = props.t;
					var state = props.useExpertConfig(snapshot => snapshot);
					if (props.view === "summary") return t("deploy.summary");
					var disabled = !state.writable || state.saving;
					return React.createElement(ui.SettingsForm, { state, onSave: props.save, onDiscard: props.discard, labels: {
						unavailable: t("deploy.unavailable"), readOnly: t("deploy.readOnly"), saveFailed: t("deploy.failed"), save: t("deploy.save"), saving: t("deploy.saving"),
					} },
						React.createElement("div", { className: "eso-config-claim" },
							React.createElement("div", { className: "eso-config-line" },
								React.createElement(ui.Switch, { label: t("deploy.claim"), title: t("deploy.claimHint"), checked: state.claim.text === "true", disabled,
									onChange: next => props.edit("autoClaim", String(next)) }),
								t("deploy.claim"),
								state.claim.overridden && React.createElement(ui.Tag, { tone: "neutral" }, t("deploy.overridden")),
								state.claim.overridden && React.createElement(ui.Button, { size: "sm", disabled, onClick: () => props.resetField("autoClaim") }, t("deploy.reset"))),
							React.createElement("p", { className: "eso-config-hint" }, t("deploy.claimHint"))),
						React.createElement(ui.SettingsValueField, { ...state.budget, id: "expert-receipt-size", label: t("deploy.size"), hint: t("deploy.sizeHint"), numeric: true,
							overriddenLabel: t("deploy.overridden"), invalidLabel: t("deploy.invalid"), resetLabel: t("deploy.reset"), disabled,
							onEdit: text => props.edit("maxResultBytes", text), onReset: () => props.resetField("maxResultBytes") }));
				});
				return function () { off(); model.dispose(); };
			})), "expert deployment settings");
		}

		/** @type {import("@deepseek-ai/dsh-client-ui-slots").LocaleDictOf<"delegation-identity">} */
		var identityEn = { loading: "Loading identity…", failed: "Identity unavailable", unknown: "Identity unknown", unnamed: "Unnamed expert" };
		/** @type {import("@deepseek-ai/dsh-client-ui-slots").LocaleDictOf<"delegation-identity">} */
		var identityZh = { loading: "正在读取身份…", failed: "身份暂不可用", unknown: "身份未知", unnamed: "未命名专家" };

		/** @param {import("@deepseek-ai/dsh-client-ui-slots").FactoryComponentPropsOf<"delegation.identity">} props */
		function DelegationIdentity(props) {
			var snapshot = props.useResource("dsh-resource://expert-identity/parent/" + encodeURIComponent(props.parentSessionId));
			var state = snapshot.status === "live" ? "unknown" : snapshot.status === "failed" ? "failed" : "loading";
			var entries = snapshot.status === "live" ? snapshot.value.entries.filter(entry => entry.parentId === props.parentSessionId
				&& (props.childSessionId !== undefined ? entry.childId === props.childSessionId : props.jobId !== undefined && entry.jobId === props.jobId)) : [];
			if (entries.length > 0) state = "known";
			return React.createElement("span", { "data-delegation-identity": "", "data-identity-state": state,
				"data-parent-session-id": props.parentSessionId, "data-child-session-id": props.childSessionId, "data-job-id": props.jobId,
				className: "bailan-delegation-identity" }, entries.length === 0 ? props.t(state) : entries.map(function (entry) {
				var names = [entry.name, entry.title].filter((name, index, all) => name !== null && name !== "" && all.indexOf(name) === index);
				var label = (names.length > 0 ? names.join(" · ") : props.t("unnamed")) + " · " + entry.source + "/" + entry.file + (entry.layer === undefined ? "" : " · " + entry.layer);
				return React.createElement("span", { key: entry.childId, "data-expert-child-id": entry.childId, title: entry.path, className: "bailan-delegation-expert" }, label);
			}));
		}

		function identityFailure(error) {
			return { ok: false, error: { code: "gateway/internal", message: error instanceof Error ? error.message : String(error), details: {} } };
		}

		/** ResourceRegistry owns caching; Gateway owns transport generations and reconnect timing. */
		function identityProvider(remote, identity) {
			return { protocol: "expert-identity", async *open(address, context) {
				var parsed;
				try { parsed = new URL(address); } catch (error) { yield identityFailure(error); return; }
				var segments = parsed.pathname.split("/");
				if (parsed.protocol !== "dsh-resource:" || parsed.hostname !== "expert-identity" || segments.length !== 3 || segments[1] !== "parent" || segments[2] === "" || parsed.search !== "" || parsed.hash !== "") {
					yield identityFailure(new Error("Unsupported identity resource address")); return;
				}
				var parentId;
				try { parentId = decodeURIComponent(segments[2]); } catch (error) { yield identityFailure(error); return; }
				var stream = remote.$stream({ name: "expertIdentity/watch",
					async *open(signal) {
						try {
							for await (var snapshot of identity.watch(parentId, signal)) {
								var value = identitySnapshotSchema.parse(snapshot);
								if (value.entries.some(entry => entry.parentId !== parentId)) throw new TypeError("Foreign parent in identity snapshot");
								yield { ok: true, value: value };
							}
						} catch (error) {
							if (!signal.aborted) yield identityFailure(error);
							throw error;
						}
					},
					ended: () => new Error("Expert identity stream ended"),
				});
				var abort = () => { void stream.dispose(); };
				context.signal.addEventListener("abort", abort, { once: true });
				if (context.signal.aborted) { abort(); return; }
				try {
					for await (var item of stream) {
						if (item.value.ok) item.accept();
						if (!context.signal.aborted) yield item.value;
					}
				} catch (error) {
					if (!context.signal.aborted) yield identityFailure(error);
				} finally {
					context.signal.removeEventListener("abort", abort);
					await stream.dispose();
				}
			} };
		}

		//#region 入口
		/** 宿主客户端服务依赖：slots（面板注册）、locale（双语词条）、remote（Typert 通道）。 */
		var inject = ["slots", "locale", "remote", "resources"];

		/**
		 * 客户端入口：注入样式与词条、挂载 Typert Remote、注册设置面板。
		 * @returns {() => void} 卸载函数（对照先例：只回收 Remote 挂载；
		 *          样式/词条/slot 注册由宿主 ctx.effect 与 slot 生命周期回收）。
		 */
		async function apply(ctx) {
			ctx.effect(function () {
				var tag = document.createElement("style");
				tag.dataset.plugin = PLUGIN_ID;
				tag.textContent = CSS;
				document.head.appendChild(tag);
				return function () { tag.remove(); };
			}, "expert-sources: style");

			ctx.effect(function () { return ctx.locale.register(NS, { zh: zh, en: en }); }, "expert-sources: dictionaries");
			var t = ctx.locale.bind(NS);
			ctx.inject(["configForms"], registerExpertSettings);

			// namespace 是独立 Cordis 服务：必须挂载后 ctx.get() 获取，
			// 直接读 ctx.remote.expertSources 会要求预先注入并死锁（先例同款注释）。
			var disposeRemote = await ctx.remote.$mount(TYPERT_REMOTE);
			var remote = ctx.get("remote." + REMOTE_NS);
			var identity = ctx.get("remote.expertIdentity");
			if (identity === undefined) throw new Error("expertIdentity Remote unavailable after mount");
			ctx.effect(() => ctx.locale.register("delegation-identity", { zh: identityZh, en: identityEn }), "expert identity: dictionaries");
			ctx.effect(() => ctx.resources.register(identityProvider(ctx.remote, identity)), "expert identity: resource");
			ctx.effect(() => ctx.slots.registerFactory({ name: "delegation.identity", scope: "session", locale: "delegation-identity" }, DelegationIdentity), "expert identity: Factory");
			var imports = ctx.get("remote.expertImports");
			var boards = ctx.get("remote.expertBoards");
			var listBoards = sessionId => boards.list(sessionId).then(unwrap);
			var readBoard = (sessionId, name) => boards.snapshot(sessionId, name).then(unwrap);
			ctx.slots.inject("conversation.agent-team.project-boards", () => ctx.slots.register({
				name: "conversation.agent-team.project-boards", locale: NS,
				inject: () => ({ listBoards, readBoard }),
			}, props => React.createElement(ProjectBoards, { ...props, key: props.sessionId })));
			var previewDefinition = (sessionId, input) => imports.preview(sessionId, input).then(unwrap);
			var confirmDefinition = (sessionId, input, token) => imports.confirm(sessionId, input, token).then(unwrap);
			if (remote === undefined) throw new Error("expert-sources Remote 挂载后不可用");

			ctx.slots.inject("settings.section", function () { return ctx.slots.register(
				// label 是 thunk：nav 行每次渲染读取，locale 切换后自动跟随。
				{ name: "settings.section", id: SLOT_ID, order: 17, label: function () { return t("settings.nav"); }, locale: NS, icon: "package" },
				function (props) { return React.createElement(ExpertSourcesSettings, Object.assign({}, props, { remote: remote, previewDefinition, confirmDefinition })); },
			); });

			// 输入框工具行的「专家」芯片。slots.inject 等到会话输入框声明该 slot 后才注册，
			// 没有会话界面的宿主里它不触发，设置面板不受影响。宿主重渲染时现读界面语言。
			var isZh = function () {
				try {
					return String(ctx.locale.getSnapshot().active).slice(0, 2) === "zh";
				} catch (cause) {
					return true;
				}
			};
			ctx.slots.inject("conversation.input.left", function () { return ctx.slots.register(
				{
					name: "conversation.input.left", id: COMPOSER_SLOT_ID, order: 20, locale: NS,
					inject: function (sessionId) { return { sessionId: sessionId }; },
				},
				function (props) { return React.createElement(ExpertComposerChip, Object.assign({}, props, { remote: remote, isZh: isZh })); },
			); });

			return function () { void disposeRemote(); };
		}
		//#endregion

		exports.inject = inject;
		exports.apply = apply;
		exports.TYPERT_REMOTE = TYPERT_REMOTE;
		exports.EXPERT_SOURCES_DESCRIPTORS = EXPERT_SOURCES_DESCRIPTORS;

		return module.exports;
	}
});
