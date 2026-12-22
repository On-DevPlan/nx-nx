// 脚本工作台的状态与动作（无 JSX，只产出给视图用）。
//
// 抽出来的原因有两个：视图文件有 300 行上限，而编辑器 / 日志这些库的接线
// 本来就该和「怎么摆」分开——布局改版时不该碰数据逻辑，反之亦然。
//
// 「选中后拿什么」在 use-script-content.tsx；这里只管动作与两条通道的编排。
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useDialog, useToast } from '../../components/ui.jsx';
import { useStore } from '../../store.jsx';
import { useScriptContent } from './use-script-content.js';
import { LS_KEY, customArgTokens, defaultTemplate, loadUi, paramTokens } from './helpers.js';
import type { AliasInfo, HeapRow, RunRecord, RunResult, SandboxResult, ScriptInfo, SideTab } from './helpers.js';

const PAGE_SIZE = 50;

export function useWorkbench() {
  const { client } = useStore();
  const toast = useToast();
  const { dialog, node: dialogNode } = useDialog();

  const savedUi = useMemo(loadUi, []);
  const [scripts, setScripts] = useState<ScriptInfo[]>([]);
  const [allScripts, setAllScripts] = useState<ScriptInfo[]>([]);
  const [scriptQuery, setScriptQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [cursorStack, setCursorStack] = useState<string[]>([]);
  const [nextCursor, setNextCursor] = useState<string | undefined>(undefined);
  const [total, setTotal] = useState(0);
  const [scriptsLoading, setScriptsLoading] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [aliases, setAliases] = useState<AliasInfo[]>([]);
  const [selected, setSelected] = useState<string | null>(savedUi.name ?? null);
  const [customName, setCustomName] = useState('');
  const [customValue, setCustomValue] = useState('');
  const [tab, setTab] = useState<SideTab>(savedUi.tab ?? 'output');
  const [panel, setPanel] = useState<string>(savedUi.panel ?? '');
  const [runResult, setRunResult] = useState<RunResult | null>(null);
  const [sandbox, setSandbox] = useState<SandboxResult | null>(null);
  const [lane, setLane] = useState<'node' | 'sandbox' | null>(null);
  const [runs, setRuns] = useState<RunRecord[]>([]);
  const [runsLoading, setRunsLoading] = useState(false);

  const sel = useScriptContent(client, selected);
  const { content, savedContent, params, paramValues, busy, setBusy, err, setErr } = sel;

  const dirty = content !== savedContent;
  const working = busy !== null;
  const current = scripts.find((s) => s.name === selected);
  const kind = current?.kind;

  // 换脚本 = 换上下文：上一次的产出不该留在屏幕上（会让人以为是新脚本跑的）
  useEffect(() => {
    setRunResult(null);
    setSandbox(null);
    setLane(null);
  }, [selected]);

  // 刷新后回到原脚本/原 tab/原面板——选择也是 UI 状态，不能每次跳回第一个
  useEffect(() => {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify({ name: selected, tab, panel }));
    } catch {
      /* 隐私模式等场景静默降级 */
    }
  }, [selected, tab, panel]);

  // 筛选防抖：逐字输入不把 /api/scripts 打爆
  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(scriptQuery), 200);
    return () => clearTimeout(t);
  }, [scriptQuery]);

  // 换筛选条件回到第一页
  useEffect(() => {
    setCursorStack([]);
  }, [debouncedQuery]);

  const cursor = cursorStack[cursorStack.length - 1];

  // 脚本列表：服务端筛选 + 游标分页（q / cursor / limit）
  useEffect(() => {
    let alive = true;
    setScriptsLoading(true);
    client['script.list']({
      q: debouncedQuery.trim() || undefined,
      cursor,
      limit: PAGE_SIZE,
    })
      .then((r) => {
        if (!alive) return;
        setScripts(r.scripts);
        setTotal(r.total ?? r.scripts.length);
        setNextCursor(r.nextCursor);
        setSelected((prev) =>
          prev && r.scripts.some((s) => s.name === prev) ? prev : (r.scripts[0]?.name ?? null),
        );
      })
      .catch((e: unknown) => {
        if (alive) setErr(String((e as { message?: string })?.message || e));
      })
      .finally(() => {
        if (alive) setScriptsLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [client, debouncedQuery, cursor, reloadTick, setErr]);

  // 共享面板选项需要全量脚本（列表本身是分页/筛选后的子集）
  useEffect(() => {
    client['script.list']({})
      .then((r) => setAllScripts(r.scripts))
      .catch(() => {});
  }, [client, reloadTick]);

  const reloadScripts = useCallback(() => setReloadTick((n) => n + 1), []);
  const nextPage = useCallback(() => {
    if (!nextCursor) return;
    setCursorStack((s) => [...s, nextCursor]);
  }, [nextCursor]);
  const prevPage = useCallback(() => setCursorStack((s) => s.slice(0, -1)), []);

  const loadRuns = useCallback(async () => {
    setRunsLoading(true);
    try {
      const r = await client['script.runs']({ limit: 30 });
      setRuns(r.runs);
    } catch {
      // 台账读不到不该打断工作——它是辅助信息
    } finally {
      setRunsLoading(false);
    }
  }, [client]);

  useEffect(() => {
    client['script.aliases']({})
      .then((r) => setAliases(r.aliases))
      .catch((e: unknown) => setErr(String((e as { message?: string })?.message || e)));
  }, [client, setErr]);

  useEffect(() => {
    if (tab === 'runs') void loadRuns();
  }, [tab, loadRuns]);

  const selectScript = useCallback(
    async (name: string) => {
      if (name === selected) return;
      if (dirty) {
        const ok = await dialog({
          title: '有未保存的修改',
          message: `切换到 ${name}.mjs 会丢失当前修改。`,
          okText: '放弃修改',
          danger: true,
        });
        if (!ok) return;
      }
      setSelected(name);
    },
    [selected, dirty, dialog],
  );

  // 保存是两条通道的共同前置：跑的必须是编辑器里那一份
  const ensureSaved = useCallback(async (): Promise<boolean> => {
    if (!selected || !dirty) return true;
    setBusy('save');
    try {
      await client['script.save']({ name: selected, content });
      sel.setSavedContent(content);
      return true;
    } catch (e) {
      toast(String((e as { message?: string })?.message || e));
      return false;
    } finally {
      setBusy(null);
    }
  }, [selected, dirty, client, content, toast, sel, setBusy]);

  const save = useCallback(async () => {
    if (!selected || !dirty || working) return;
    if (await ensureSaved()) toast(`已保存 ${selected}.mjs`);
  }, [selected, dirty, working, ensureSaved, toast]);

  const argv = useCallback(
    () => [...paramTokens(params, paramValues), ...customArgTokens(customName, customValue)],
    [params, paramValues, customName, customValue],
  );

  const run = useCallback(async () => {
    if (!selected || working) return;
    setTab('output');
    setErr('');
    if (!(await ensureSaved())) return;
    setBusy('run');
    try {
      setRunResult(await client['script.run']({ name: selected, args: argv(), panel: panel || undefined }));
      setSandbox(null);
      setLane('node');
    } catch (e) {
      setRunResult({
        script: selected,
        path: '',
        code: 1,
        stdout: '',
        stderr: String((e as { message?: string })?.message || e),
      });
      setLane('node');
    } finally {
      setBusy(null);
    }
  }, [selected, working, ensureSaved, client, panel, argv, setBusy, setErr]);

  const runSandbox = useCallback(async () => {
    if (!selected || working) return;
    setTab('output');
    setErr('');
    if (!(await ensureSaved())) return;
    setBusy('sandbox');
    try {
      setSandbox(
        await client['script.sandbox']({ name: selected, panel: panel || undefined, args: argv() }),
      );
      setRunResult(null);
      setLane('sandbox');
      // 跑完顺手刷台账：切到「台账」时看到的应该包含刚才这次
      void loadRuns();
    } catch (e) {
      toast(String((e as { message?: string })?.message || e));
    } finally {
      setBusy(null);
    }
  }, [selected, working, ensureSaved, client, panel, argv, loadRuns, toast, setBusy, setErr]);

  const create = useCallback(async () => {
    const raw = await dialog({
      title: '新建脚本',
      message: '脚本名（不含 .mjs）；以 .short 结尾表示短脚本（沙箱执行）。',
      input: true,
      placeholder: 'my-script',
    });
    if (typeof raw !== 'string') return;
    const name = raw.trim().replace(/\.mjs$/i, '');
    if (!name) return;
    setBusy('create');
    try {
      const r = await client['script.create']({ name, content: defaultTemplate(name) });
      setScriptQuery('');
      setDebouncedQuery('');
      setCursorStack([]);
      setSelected(r.name);
      reloadScripts();
      toast(`已创建 ${r.name}.mjs`);
    } catch (e) {
      toast(String((e as { message?: string })?.message || e));
    } finally {
      setBusy(null);
    }
  }, [dialog, client, reloadScripts, toast, setBusy]);

  // 删除立即执行（可撤销）：进回收箱并在提示条里给「撤回」与回收箱地址。
  const remove = useCallback(async () => {
    if (!selected) return;
    const name = selected;
    setBusy('delete');
    try {
      const r = await client['script.delete']({ name });
      setSelected(null);
      reloadScripts();
      toast(`已移入回收箱 ${r.name}.mjs`, {
        detail: `回收箱：${r.trash}`,
        action: {
          label: '撤回',
          onClick: async () => {
            try {
              const restored = await client['script.restore']({ trash: r.trashId });
              setScriptQuery('');
              setDebouncedQuery('');
              setCursorStack([]);
              setSelected(restored.name);
              reloadScripts();
              toast(`已恢复 ${restored.name}.mjs`);
            } catch (e) {
              toast(String((e as { message?: string })?.message || e));
            }
          },
        },
      });
    } catch (e) {
      toast(String((e as { message?: string })?.message || e));
    } finally {
      setBusy(null);
    }
  }, [selected, client, toast, reloadScripts, setBusy]);

  // Ctrl/Cmd+S 保存；Ctrl/Cmd+Enter 按当前脚本类型跑对应通道
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      if (e.key === 's') {
        e.preventDefault();
        void save();
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        if (kind === 'short') void runSandbox();
        else if (kind !== 'shared') void run();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [save, run, runSandbox, kind]);

  const aliasGroups = useMemo(() => {
    const m = new Map<string, AliasInfo[]>();
    for (const a of aliases) {
      const list = m.get(a.group) || [];
      list.push(a);
      m.set(a.group, list);
    }
    return [...m.entries()];
  }, [aliases]);

  // 变量堆：只看「最近一次跑的那条通道」——两条混在一起会让人分不清哪来的
  const heap: HeapRow[] = useMemo(() => {
    if (lane === 'sandbox') return sandbox?.heap ?? [];
    if (lane === 'node') return runResult?.heap ?? [];
    return [];
  }, [lane, sandbox, runResult]);

  const sharedPanels = useMemo(() => allScripts.filter((s) => s.kind === 'shared'), [allScripts]);

  return {
    dialogNode,
    scripts,
    scriptQuery,
    setScriptQuery,
    scriptsLoading,
    total,
    hasNext: Boolean(nextCursor),
    hasPrev: cursorStack.length > 0,
    nextPage,
    prevPage,
    reloadScripts,
    sharedPanels,
    selected,
    current,
    kind,
    content,
    dirty,
    busy,
    working,
    err,
    params,
    paramValues,
    customName,
    customValue,
    tab,
    panel,
    runResult,
    sandbox,
    heap,
    runs,
    runsLoading,
    aliasGroups,
    setContent: sel.setContent,
    setCustomName,
    setCustomValue,
    setTab,
    setPanel,
    setParamValues: sel.setParamValues,
    selectScript,
    save,
    run,
    runSandbox,
    create,
    remove,
    loadRuns,
  };
}

export type Workbench = ReturnType<typeof useWorkbench>;
