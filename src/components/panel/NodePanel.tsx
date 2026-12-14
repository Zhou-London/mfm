"use client";

import {
  AlertDialog,
  Breadcrumbs,
  Button,
  CloseButton,
  InputGroup,
  Popover,
  ScrollShadow,
  Separator,
  Spinner,
  Tabs,
  TextArea,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  toast,
} from "@heroui/react";
import {
  ArrowRight,
  BookOpen,
  Box,
  GitBranchPlus,
  Layers,
  Maximize2,
  Minimize2,
  MousePointerClick,
  SendHorizontal,
  Star,
  Trash,
  WandSparkles,
} from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useSWRConfig } from "swr";
import { useJobDraft, useJobs, useNodeJobs, type TrackedJob } from "@/components/map/JobsProvider";
import { ActivityLines } from "@/components/panel/ActivityLines";
import { Markdown } from "@/components/panel/Markdown";
import { parseQuiz, QuizDeck } from "@/components/panel/QuizDeck";
import { SandboxFrame } from "@/components/panel/SandboxFrame";
import { StreamingMarkdown } from "@/components/panel/StreamingMarkdown";
import { useContents } from "@/hooks/useData";
import { api, errorMessage, keys } from "@/lib/api";
import type { ContentDTO, ContentKind, JobKind, MapDetail, NodeDTO } from "@/lib/contracts";
import { ancestry, canEarn } from "@/lib/graph";

const CONTENT_ICON: Record<ContentKind, typeof BookOpen> = {
  explanation: BookOpen,
  interactive: MousePointerClick,
  animation: Box,
  quiz: Layers,
};

const JOB_ICON: Record<JobKind, typeof BookOpen> = {
  outline: GitBranchPlus,
  explain: BookOpen,
  expand: GitBranchPlus,
  visualize: WandSparkles,
  quiz: Layers,
};

/** What each level of a lesson gives the learner: the picture, how it works, the exact version. */
const LEVEL_NAME = ["直觉", "原理", "严格"] as const;

type NodeJob = TrackedJob & { lines: string[] };

/**
 * Things written by themselves the first time they are looked at, once per session (survives panel
 * remounts): a level of a lesson, the quiz, the root's overview. Deleting one does not bring it back.
 */
const autoStarted = new Set<string>();

/** One tab of the panel: a level of the lesson, another content, something being written, or the quiz. */
type TabItem =
  | { key: string; type: "level"; level: number; content?: ContentDTO; job?: NodeJob }
  | { key: string; type: "content"; content: ContentDTO }
  | { key: string; type: "writing"; job: NodeJob }
  | { key: string; type: "quiz"; content?: ContentDTO; job?: NodeJob };

const QUIZ_TAB = "quiz";
const levelTab = (level: number) => `level:${level}`;
const jobTab = (jobId: string) => `job:${jobId}`;

function buildTabs(node: NodeDTO, contents: ContentDTO[], jobs: NodeJob[]): TabItem[] {
  const tabs: TabItem[] = [];
  const isRoot = node.parentId === null;
  if (!isRoot) {
    for (let level = 1; level <= node.levels; level++) {
      tabs.push({
        key: levelTab(level),
        type: "level",
        level,
        content: contents.findLast((c) => c.kind === "explanation" && c.level === level),
        job: jobs.find((j) => j.kind === "explain" && j.level === level),
      });
    }
  }
  // Answers to questions, the root's overview, explanations from before lessons had levels, visualizations.
  for (const c of contents) {
    if (c.kind !== "quiz" && c.level === null) tabs.push({ key: c.id, type: "content", content: c });
  }
  for (const j of jobs) {
    if (j.kind === "explain" && (j.level ?? null) === null) tabs.push({ key: jobTab(j.id), type: "writing", job: j });
  }
  // The quiz closes the lesson: it is there from the start, and opens with the last star.
  if (!isRoot) {
    tabs.push({
      key: QUIZ_TAB,
      type: "quiz",
      content: contents.findLast((c) => c.kind === "quiz"),
      job: jobs.find((j) => j.kind === "quiz"),
    });
  }
  return tabs;
}

/**
 * Where the panel opens. A node that has not been started opens on its first level, which is then
 * written. After that it opens on something that is already there to read, as far along as the learner
 * is: the next level and the quiz are written when they are asked for, not because the node was opened.
 */
function defaultTab(node: NodeDTO, tabs: TabItem[]): TabItem | undefined {
  if (node.parentId === null) return tabs[tabs.length - 1];
  const level = (k: number) => tabs.find((t) => t.key === levelTab(k));
  /** The tab, if it has something in it or on its way. */
  const filled = (t: TabItem | undefined) =>
    t && (t.type === "level" || t.type === "quiz") && (t.content || t.job) ? t : undefined;
  if (node.stars === 0) return level(1) ?? tabs[0];
  const next =
    node.stars < node.levels
      ? filled(level(node.stars + 1))
      : node.quizPassed
        ? undefined
        : filled(tabs.find((t) => t.key === QUIZ_TAB));
  return next ?? filled(level(node.stars)) ?? tabs.find((t) => t.type === "content") ?? level(node.stars) ?? tabs[0];
}

interface Props {
  map: MapDetail;
  node: NodeDTO;
  onClose: () => void;
  onSelect: (nodeId: string) => void;
  onRevealed: (ids: string[]) => void;
  fullscreen: boolean;
  onFullscreenChange: (fullscreen: boolean) => void;
}

export function NodePanel({
  map,
  node,
  onClose,
  onSelect,
  onRevealed,
  fullscreen,
  onFullscreenChange,
}: Props) {
  const { mutate } = useSWRConfig();
  const { track } = useJobs();
  const jobs = useNodeJobs(node.id);
  const { data: contents } = useContents(map.id, node.id);
  const path = useMemo(() => ancestry(map.nodes, node.id), [map.nodes, node.id]);
  const parent = path.length > 1 ? path[path.length - 2] : undefined;
  const ready = map.status === "ready";
  /** The map's title: an overview to read, not something to learn or to build on. */
  const isRoot = node.parentId === null;
  /** The tab the learner picked, or was taken to; until then the panel opens where they are in the lesson. */
  const [choice, setChoice] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<ContentDTO | null>(null);
  /**
   * The change of progress that is on its way to the server. A star shows at once, and with it the next
   * level or the quiz; what they ask the server for has to arrive after the star did.
   */
  const saving = useRef<Promise<void>>(Promise.resolve());

  const tabs = useMemo(() => buildTabs(node, contents ?? [], jobs), [node, contents, jobs]);
  const selected =
    tabs.find((t) => t.key === choice) ??
    // The answer that was being written has been saved: it is the newest explanation outside the lesson.
    (choice?.startsWith("job:")
      ? tabs.findLast((t) => t.type === "content" && t.content.kind === "explanation")
      : undefined) ??
    defaultTab(node, tabs);
  const selectedContent = selected && "content" in selected ? selected.content : undefined;

  /** Start a job and follow it. Resolves to its id, or null when it could not be started. */
  const start = async (
    kind: JobKind,
    call: () => Promise<{ jobId: string }>,
    level: number | null = null,
  ): Promise<string | null> => {
    try {
      await saving.current;
      const { jobId } = await call();
      track({ id: jobId, kind, nodeId: node.id, level });
      return jobId;
    } catch (err) {
      toast.danger(errorMessage(err));
      return null;
    }
  };

  const ask = async (question: string) => {
    const jobId = await start("explain", () => api.explain(map.id, node.id, { question }));
    if (jobId) setChoice(jobTab(jobId));
  };

  /** Apply a change of this node's progress at once, send it, and bring in what it unlocked. */
  const progress = (patch: { stars: number } | { quizPassed: true }) => {
    saving.current = saveProgress(patch);
  };

  const saveProgress = async (patch: { stars: number } | { quizPassed: true }) => {
    const stars = "stars" in patch ? patch.stars : node.stars;
    const quizPassed = "stars" in patch ? node.quizPassed && stars >= node.stars : true;
    const optimistic: MapDetail = {
      ...map,
      stars: map.stars + stars - node.stars,
      nodes: map.nodes.map((n) => (n.id === node.id ? { ...n, stars, quizPassed } : n)),
    };
    void mutate(keys.map(map.id), optimistic, { revalidate: false });
    try {
      const { revealed } = await api.setProgress(map.id, node.id, patch);
      // Before the refetch brings them in, so they can appear one by one.
      if (revealed.length) onRevealed(revealed);
      await mutate(keys.map(map.id));
      void mutate(keys.maps);
    } catch (err) {
      toast.danger(errorMessage(err));
      void mutate(keys.map(map.id));
    }
  };

  /** What this node unlocks, as far as the map shows it: where the learner can go from here. */
  const unlocked = useMemo(
    () => map.nodes.filter((n) => n.parentId === node.id && n.state === "revealed"),
    [map.nodes, node.id],
  );

  const remove = async (content: ContentDTO) => {
    setConfirming(null);
    // What is deleted is not written again by itself.
    if (content.kind === "quiz") autoStarted.add(`${map.id}:${node.id}:${QUIZ_TAB}`);
    else if (content.level !== null) autoStarted.add(`${map.id}:${node.id}:${levelTab(content.level)}`);
    else if (isRoot) autoStarted.add(`${map.id}:${node.id}:overview`);
    try {
      await mutate(
        keys.contents(map.id, node.id),
        async (prev?: ContentDTO[]) => {
          await api.deleteContent(map.id, content.id);
          return prev?.filter((c) => c.id !== content.id);
        },
        { revalidate: false },
      );
      void mutate(keys.map(map.id));
    } catch (err) {
      toast.danger(errorMessage(err));
    }
  };

  // The root has no lesson; the first time it is opened it gets its overview.
  const overviewWanted = isRoot && ready && contents?.length === 0 && jobs.length === 0;
  useEffect(() => {
    const key = `${map.id}:${node.id}:overview`;
    if (!overviewWanted || autoStarted.has(key)) return;
    autoStarted.add(key);
    const nodeId = node.id;
    api
      .explain(map.id, nodeId)
      .then(({ jobId }) => track({ id: jobId, kind: "explain", nodeId, level: null }))
      .catch((err) => toast.danger(errorMessage(err)));
  }, [overviewWanted, map.id, node.id, track]);

  const strips = jobs.filter((j) => j.kind === "expand" || j.kind === "visualize");

  return (
    <div className="mfm-fade flex h-full flex-col">
      <header className="flex items-start gap-1 py-3 pr-3 pl-5">
        <Breadcrumbs className="min-w-0 flex-1 flex-wrap" onAction={(key) => onSelect(String(key))}>
          {path.map((n, i) =>
            i === path.length - 1 ? (
              <Breadcrumbs.Item key={n.id} className="[&_.breadcrumbs__link]:text-lg [&_.breadcrumbs__link]:font-semibold [&_.breadcrumbs__link]:text-foreground" id={n.id}>
                {n.title}
              </Breadcrumbs.Item>
            ) : (
              <Breadcrumbs.Item key={n.id} className="text-sm" id={n.id}>
                {n.title}
              </Breadcrumbs.Item>
            ),
          )}
        </Breadcrumbs>
        {!isRoot && (
          <Tip label="接着学什么">
            <Button
              isIconOnly
              aria-label="接着学什么"
              isDisabled={!ready || jobs.some((j) => j.kind === "expand")}
              size="sm"
              variant="ghost"
              onPress={() => start("expand", () => api.expand(map.id, node.id))}
            >
              <GitBranchPlus className="size-4" />
            </Button>
          </Tip>
        )}
        <VisualizeButton
          isDisabled={!ready}
          onSubmit={(kind, hint) =>
            start("visualize", () => api.visualize(map.id, node.id, kind, hint))
          }
        />
        <Separator className="mx-1 h-5 self-center" orientation="vertical" />
        <Tip label={fullscreen ? "退出全屏" : "全屏"}>
          <Button
            isIconOnly
            aria-label={fullscreen ? "退出全屏" : "全屏"}
            size="sm"
            variant="ghost"
            onPress={() => onFullscreenChange(!fullscreen)}
          >
            {fullscreen ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
          </Button>
        </Tip>
        <CloseButton aria-label="关闭" onPress={onClose} />
      </header>

      {strips.length > 0 && (
        <div className="flex flex-col gap-2 px-5 pt-2">
          {strips.map((j) => (
            <JobStrip key={j.id} job={j} />
          ))}
        </div>
      )}

      <div className="min-h-0 flex-1 px-4 pt-3">
        {!contents ? (
          <Centered>
            <Spinner />
          </Centered>
        ) : !selected ? (
          // Only the root can have nothing to show: its overview was deleted, or could not be written.
          <Centered>
            {node.summary && <p className="text-center text-base leading-relaxed">{node.summary}</p>}
            {overviewWanted && !autoStarted.has(`${map.id}:${node.id}:overview`) ? (
              <Spinner />
            ) : (
              <StartButton
                icon={BookOpen}
                isDisabled={!ready}
                label="讲解"
                onPress={() => start("explain", () => api.explain(map.id, node.id))}
              />
            )}
          </Centered>
        ) : (
          <Tabs
            className="flex h-full flex-col"
            selectedKey={selected.key}
            variant="secondary"
            onSelectionChange={(key) => setChoice(String(key))}
          >
            <div className="flex min-h-8 items-center gap-1">
              {/* A single text needs no tab to pick it: the root with nothing but its overview. */}
              <Tabs.ListContainer
                className={tabs.length > 1 ? "w-fit max-w-full min-w-0 overflow-x-auto" : "hidden"}
              >
                <Tabs.List aria-label="内容" className="!min-w-0">
                  {tabs.map((t) => (
                    <TabLabel key={t.key} isSelected={t.key === selected.key} node={node} tab={t} />
                  ))}
                </Tabs.List>
              </Tabs.ListContainer>
              {selectedContent && (
                <Tip label="删除">
                  <Button
                    isIconOnly
                    aria-label="删除"
                    className="ml-auto shrink-0 text-muted"
                    size="sm"
                    variant="ghost"
                    onPress={() => setConfirming(selectedContent)}
                  >
                    <Trash className="size-3.5" />
                  </Button>
                </Tip>
              )}
            </div>
            {tabs.map((t) => (
              <Tabs.Panel key={t.key} className="min-h-0 flex-1 pt-3" id={t.key}>
                {t.type === "level" ? (
                  <LevelView
                    autoKey={`${map.id}:${node.id}:${t.key}`}
                    canStart={ready}
                    node={node}
                    parent={parent}
                    tab={t}
                    unlocked={unlocked}
                    onOpen={setChoice}
                    onSelect={onSelect}
                    onSetStars={(stars) => {
                      // The star is taken where the learner is; where to go next is theirs to pick.
                      setChoice(t.key);
                      progress({ stars });
                    }}
                    onStart={() =>
                      start("explain", () => api.explain(map.id, node.id, { level: t.level }), t.level)
                    }
                  />
                ) : t.type === "quiz" ? (
                  <QuizView
                    autoKey={`${map.id}:${node.id}:${t.key}`}
                    canStart={ready}
                    node={node}
                    passed={node.quizPassed}
                    tab={t}
                    unlocked={unlocked}
                    onSelect={onSelect}
                    onPassed={() => {
                      // Stay with the cleared deck: a passed quiz is no longer where the panel opens.
                      setChoice(QUIZ_TAB);
                      progress({ quizPassed: true });
                    }}
                    onStart={() => start("quiz", () => api.quiz(map.id, node.id))}
                  />
                ) : t.type === "writing" ? (
                  <Writing job={t.job} summary={node.summary} />
                ) : t.content.kind === "explanation" ? (
                  <Reading>
                    <Markdown>{t.content.body}</Markdown>
                  </Reading>
                ) : (
                  <div className="h-full pb-3">
                    <SandboxFrame contentId={t.content.id} title={t.content.title} />
                  </div>
                )}
              </Tabs.Panel>
            ))}
          </Tabs>
        )}
      </div>

      <QuestionInput isDisabled={!ready} onSubmit={ask} />

      <AlertDialog.Backdrop isOpen={confirming !== null} onOpenChange={(open) => !open && setConfirming(null)}>
        <AlertDialog.Container size="sm">
          <AlertDialog.Dialog>
            <AlertDialog.Header>
              <AlertDialog.Icon status="danger" />
              <AlertDialog.Heading>删除「{confirming && contentName(confirming)}」？</AlertDialog.Heading>
            </AlertDialog.Header>
            <AlertDialog.Footer>
              <Button slot="close" variant="tertiary">
                取消
              </Button>
              <Button variant="danger" onPress={() => confirming && remove(confirming)}>
                删除
              </Button>
            </AlertDialog.Footer>
          </AlertDialog.Dialog>
        </AlertDialog.Container>
      </AlertDialog.Backdrop>
    </div>
  );
}

/** What a content is called where it has to be named: a level by its name, anything else by its title. */
function contentName(content: ContentDTO): string {
  return content.level !== null ? (LEVEL_NAME[content.level - 1] ?? content.title) : content.title;
}

/* ---------- Tabs ---------- */

/**
 * The pill that slides to the selected tab. React Aria moves it from where it was, and under StrictMode
 * it stays there when it is mounted already selected (a tab added and selected in one go). So it is
 * mounted first and told that it is selected in the commit after.
 */
function Indicator({ isSelected }: { isSelected: boolean }) {
  const [mounted, setMounted] = useState(false);
  // The second render, before anything is painted, is the point.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useLayoutEffect(() => setMounted(true), []);
  return <Tabs.Indicator isSelected={mounted && isSelected} />;
}

/** HeroUI gives every tab the same share of the list; these keep the width of their own label. */
const TAB = "!w-auto shrink-0 gap-1.5 whitespace-nowrap";

/** A star of the lesson. It pops when it is earned in front of the learner, not when it is merely shown. */
function EarnedStar({ earned, className }: { earned: boolean; className: string }) {
  const [was, setWas] = useState(earned);
  const [popping, setPopping] = useState(false);
  if (was !== earned) {
    setWas(earned);
    setPopping(earned);
  }
  return (
    <Star
      className={`${className} ${earned ? "mfm-star" : ""} ${popping ? "mfm-star-earned" : ""}`}
      fill={earned ? "currentColor" : "none"}
      onAnimationEnd={() => setPopping(false)}
    />
  );
}

function TabLabel({ tab, node, isSelected }: { tab: TabItem; node: NodeDTO; isSelected: boolean }) {
  if (tab.type === "level") {
    const earned = node.stars >= tab.level;
    const name = LEVEL_NAME[tab.level - 1];
    return (
      // Levels are read in order: a level opens once the one before it is finished.
      <Tabs.Tab
        aria-label={earned ? `${name}，已拿到星星` : name}
        className={TAB}
        id={tab.key}
        isDisabled={tab.level > node.stars + 1}
      >
        <EarnedStar className="size-3.5 shrink-0" earned={earned} />
        {name}
        <Indicator isSelected={isSelected} />
      </Tabs.Tab>
    );
  }
  if (tab.type === "quiz") {
    return (
      <Tabs.Tab aria-label="测验" className={TAB} id={tab.key} isDisabled={node.stars < node.levels}>
        <Layers className={`size-3.5 shrink-0 ${node.quizPassed ? "mfm-star" : ""}`} />
        测验
        <Indicator isSelected={isSelected} />
      </Tabs.Tab>
    );
  }
  if (tab.type === "writing") {
    return (
      <Tabs.Tab aria-label="正在写" className={TAB} id={tab.key}>
        <Spinner size="sm" />
        <Indicator isSelected={isSelected} />
      </Tabs.Tab>
    );
  }
  const Icon = CONTENT_ICON[tab.content.kind];
  // The root's overview carries the root's name, which the header already shows.
  const named = node.parentId !== null || tab.content.title.trim() !== node.title.trim();
  return (
    <Tabs.Tab aria-label={tab.content.title} className={TAB} id={tab.key}>
      <Icon className="size-3.5 shrink-0" />
      {named && <span className="max-w-36 truncate">{tab.content.title}</span>}
      <Indicator isSelected={isSelected} />
    </Tabs.Tab>
  );
}

/** The column a text is read in. The same element holds a text while it is written and once it is saved. */
function Reading({ children }: { children: ReactNode }) {
  return (
    <ScrollShadow className="h-full px-1 pb-12">
      <div className="mx-auto max-w-3xl">{children}</div>
    </ScrollShadow>
  );
}

function Centered({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto flex h-full max-w-xl flex-col items-center justify-center gap-5 px-6">{children}</div>
  );
}

/** Something to read while the first words are on their way. */
function Waiting({ summary, lines }: { summary?: string; lines: string[] }) {
  return (
    <Centered>
      {summary && <p className="text-center text-base leading-relaxed">{summary}</p>}
      <Spinner />
      <ActivityLines centered lines={lines} />
    </Centered>
  );
}

function StartButton({
  icon: Icon,
  label,
  isDisabled,
  onPress,
}: {
  icon: typeof BookOpen;
  label: string;
  isDisabled: boolean;
  onPress: () => void;
}) {
  return (
    <Tip label={label}>
      <Button isIconOnly aria-label={label} isDisabled={isDisabled} variant="secondary" onPress={onPress}>
        <Icon className="size-5" />
      </Button>
    </Tip>
  );
}

/** A text that is being written: an answer, or the root's overview. */
function Writing({ job, summary }: { job: NodeJob; summary?: string }) {
  const draft = useJobDraft(job.id);
  if (!draft) return <Waiting lines={job.lines} summary={summary} />;
  return (
    <Reading>
      <StreamingMarkdown text={draft} />
    </Reading>
  );
}

/**
 * Starts `onStart` by itself the first time this is shown with nothing there (once per session, see
 * `autoStarted`). Returns whether that start is still on its way, so a spinner can stand in for it.
 */
function useAutoStart(key: string, wanted: boolean, onStart: () => Promise<string | null>): boolean {
  const [failed, setFailed] = useState(false);
  const [fresh] = useState(() => !autoStarted.has(key));
  useEffect(() => {
    if (!wanted || autoStarted.has(key)) return;
    autoStarted.add(key);
    void onStart().then((jobId) => {
      if (jobId === null) setFailed(true);
    });
    // `onStart` is a new function on every render; the key says what it starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, wanted]);
  return wanted && fresh && !failed;
}

/* ---------- A level of the lesson ---------- */

function LevelView({
  tab,
  node,
  parent,
  autoKey,
  canStart,
  onStart,
  onSetStars,
  onSelect,
  unlocked,
  onOpen,
}: {
  tab: Extract<TabItem, { type: "level" }>;
  node: NodeDTO;
  parent: NodeDTO | undefined;
  autoKey: string;
  canStart: boolean;
  onStart: () => Promise<string | null>;
  onSetStars: (stars: number) => void;
  onSelect: (nodeId: string) => void;
  unlocked: NodeDTO[];
  onOpen: (tabKey: string) => void;
}) {
  const draft = useJobDraft(tab.job?.id);
  const starting = useAutoStart(autoKey, canStart && !tab.content && !tab.job, onStart);

  if (tab.content || draft) {
    return (
      <Reading>
        {tab.content ? <Markdown>{tab.content.body}</Markdown> : <StreamingMarkdown text={draft} />}
        {tab.content && (
          <LevelEnd
            level={tab.level}
            node={node}
            parent={parent}
            unlocked={unlocked}
            onOpen={onOpen}
            onSelect={onSelect}
            onSetStars={onSetStars}
          />
        )}
      </Reading>
    );
  }
  if (tab.job || starting) return <Waiting lines={tab.job?.lines ?? []} summary={node.summary} />;
  return (
    <Centered>
      {node.summary && <p className="text-center text-base leading-relaxed">{node.summary}</p>}
      <StartButton icon={BookOpen} isDisabled={!canStart} label="讲解" onPress={() => void onStart()} />
    </Centered>
  );
}

/**
 * The end of a level: taking its star, and from there the ways on — deeper into this node, or along the
 * map to what it unlocks. A star leans on the same level of the node this one builds on.
 */
function LevelEnd({
  node,
  level,
  parent,
  unlocked,
  onSetStars,
  onSelect,
  onOpen,
}: {
  node: NodeDTO;
  level: number;
  parent: NodeDTO | undefined;
  unlocked: NodeDTO[];
  onSetStars: (stars: number) => void;
  onSelect: (nodeId: string) => void;
  onOpen: (tabKey: string) => void;
}) {
  const earned = node.stars >= level;
  const blocked = !earned && !canEarn(node, level, parent);
  /** The learner's latest star: the place the lesson goes on from. */
  const latest = level === node.stars;
  return (
    <div className="mt-10 flex flex-col items-center gap-4">
      <ToggleButton
        // Only the latest star can be given back.
        isDisabled={earned ? !latest : blocked}
        isSelected={earned}
        onChange={(on) => onSetStars(on ? level : level - 1)}
      >
        <EarnedStar className="size-4" earned={earned} />
        学会了
      </ToggleButton>
      {blocked && parent && (
        <Button size="sm" variant="ghost" onPress={() => onSelect(parent.id)}>
          先学「{parent.title}」的{LEVEL_NAME[Math.min(level, parent.levels) - 1]}
          <ArrowRight className="size-3.5" />
        </Button>
      )}
      {earned && (
        <WaysOn node={node} unlocked={unlocked} onSelect={onSelect}>
          {latest && level < node.levels && (
            <Button size="sm" variant="secondary" onPress={() => onOpen(levelTab(level + 1))}>
              <Star className="size-3.5" />
              {LEVEL_NAME[level]}
              <ArrowRight className="size-3.5" />
            </Button>
          )}
          {latest && level === node.levels && !node.quizPassed && (
            <Button size="sm" variant="secondary" onPress={() => onOpen(QUIZ_TAB)}>
              <Layers className="size-3.5" />
              测验
              <ArrowRight className="size-3.5" />
            </Button>
          )}
        </WaysOn>
      )}
    </div>
  );
}

/** Where to go from here: what this node itself still offers (the children), then the nodes it unlocks. */
function WaysOn({
  node,
  unlocked,
  onSelect,
  children,
}: {
  node: NodeDTO;
  unlocked: NodeDTO[];
  onSelect: (nodeId: string) => void;
  children?: ReactNode;
}) {
  return (
    <nav aria-label={`从「${node.title}」继续`} className="flex flex-wrap items-center justify-center gap-2">
      {children}
      {unlocked.map((n) => (
        <Button key={n.id} size="sm" variant="tertiary" onPress={() => onSelect(n.id)}>
          {n.title}
          <ArrowRight className="size-3.5" />
        </Button>
      ))}
    </nav>
  );
}

/* ---------- The quiz ---------- */

function QuizView({
  tab,
  passed,
  autoKey,
  canStart,
  onStart,
  onPassed,
  node,
  unlocked,
  onSelect,
}: {
  tab: Extract<TabItem, { type: "quiz" }>;
  passed: boolean;
  autoKey: string;
  canStart: boolean;
  onStart: () => Promise<string | null>;
  onPassed: () => void;
  node: NodeDTO;
  unlocked: NodeDTO[];
  onSelect: (nodeId: string) => void;
}) {
  const cards = useMemo(() => (tab.content ? parseQuiz(tab.content.body) : null), [tab.content]);
  const usable = cards !== null && cards.length > 0;
  const starting = useAutoStart(autoKey, canStart && !usable && !tab.job, onStart);

  if (usable && tab.content) {
    return (
      <QuizDeck key={tab.content.id} cards={cards} onPassed={() => !passed && onPassed()}>
        <WaysOn node={node} unlocked={unlocked} onSelect={onSelect} />
      </QuizDeck>
    );
  }
  if (tab.job || starting) return <Waiting lines={tab.job?.lines ?? []} />;
  return (
    <Centered>
      <StartButton icon={Layers} isDisabled={!canStart} label="出题" onPress={() => void onStart()} />
    </Centered>
  );
}

/* ---------- Jobs that do not write into a tab ---------- */

function JobStrip({ job }: { job: NodeJob }) {
  const Icon = JOB_ICON[job.kind];
  // Half a visualization cannot be shown; how much of it has been written can.
  const written = useJobDraft(job.id).length;
  return (
    <div className="flex items-start gap-2 rounded-xl bg-surface-secondary px-3 py-2">
      <span className="flex items-center gap-1.5 pt-0.5">
        <Spinner size="sm" />
        <Icon className="size-3.5 text-muted" />
      </span>
      <ActivityLines lines={job.lines} max={3} />
      {written > 0 && (
        <span className="shrink-0 font-mono text-[11px] text-muted tabular-nums">
          {(written / 1024).toFixed(1)} KB
        </span>
      )}
    </div>
  );
}

function VisualizeButton({
  isDisabled,
  onSubmit,
}: {
  isDisabled: boolean;
  onSubmit: (kind: "interactive" | "animation", hint?: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<"interactive" | "animation">("interactive");
  const [hint, setHint] = useState("");

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    onSubmit(kind, hint.trim() || undefined);
    setHint("");
    setOpen(false);
  };

  return (
    <Popover isOpen={open} onOpenChange={setOpen}>
      <Tip label="可视化">
        <Button isIconOnly aria-label="可视化" isDisabled={isDisabled} size="sm" variant="ghost">
          <WandSparkles className="size-4" />
        </Button>
      </Tip>
      <Popover.Content className="w-80" placement="bottom start">
        <Popover.Dialog aria-label="可视化">
          <form className="flex flex-col gap-3" onSubmit={submit}>
            <ToggleButtonGroup
              disallowEmptySelection
              fullWidth
              aria-label="类型"
              selectedKeys={[kind]}
              selectionMode="single"
              size="sm"
              onSelectionChange={(keys) => {
                const next = [...keys][0];
                if (next) setKind(next as "interactive" | "animation");
              }}
            >
              <ToggleButton id="interactive">
                <MousePointerClick className="size-4" />
                交互
              </ToggleButton>
              <ToggleButton id="animation">
                <ToggleButtonGroup.Separator />
                <Box className="size-4" />
                3D 动画
              </ToggleButton>
            </ToggleButtonGroup>
            <TextField aria-label="提示" fullWidth value={hint} onChange={setHint}>
              <TextArea placeholder="提示（可选）" rows={3} variant="secondary" />
            </TextField>
            <Button fullWidth size="sm" type="submit">
              <WandSparkles className="size-4" />
              生成
            </Button>
          </form>
        </Popover.Dialog>
      </Popover.Content>
    </Popover>
  );
}

function QuestionInput({
  isDisabled,
  onSubmit,
}: {
  isDisabled: boolean;
  onSubmit: (question: string) => void;
}) {
  const [question, setQuestion] = useState("");
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const q = question.trim();
    if (!q) return;
    onSubmit(q);
    setQuestion("");
  };
  return (
    <form className="border-t border-separator p-3" onSubmit={submit}>
      <TextField aria-label="追问" fullWidth isDisabled={isDisabled} value={question} onChange={setQuestion}>
        <InputGroup fullWidth>
          <InputGroup.Input placeholder="追问…" />
          <InputGroup.Suffix className="pr-1">
            <Button
              isIconOnly
              aria-label="发送"
              isDisabled={!question.trim()}
              size="sm"
              type="submit"
              variant="ghost"
            >
              <SendHorizontal className="size-4" />
            </Button>
          </InputGroup.Suffix>
        </InputGroup>
      </TextField>
    </form>
  );
}

function Tip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip delay={300}>
      {children}
      <Tooltip.Content>{label}</Tooltip.Content>
    </Tooltip>
  );
}
