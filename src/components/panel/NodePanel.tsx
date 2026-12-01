"use client";

import {
  AlertDialog,
  Breadcrumbs,
  Button,
  CloseButton,
  InputGroup,
  Popover,
  ScrollShadow,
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
  BookOpen,
  Box,
  Check,
  GitBranchPlus,
  Maximize2,
  Minimize2,
  MousePointerClick,
  SendHorizontal,
  Trash,
  WandSparkles,
} from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { useSWRConfig } from "swr";
import { useJobs, useNodeJobs, type TrackedJob } from "@/components/map/JobsProvider";
import { ActivityLines } from "@/components/panel/ActivityLines";
import { Markdown } from "@/components/panel/Markdown";
import { SandboxFrame } from "@/components/panel/SandboxFrame";
import { useContents } from "@/hooks/useData";
import { api, errorMessage, keys } from "@/lib/api";
import type { ContentDTO, ContentKind, JobKind, MapDetail, NodeDTO } from "@/lib/contracts";
import { ancestry } from "@/lib/graph";

const CONTENT_ICON: Record<ContentKind, typeof BookOpen> = {
  explanation: BookOpen,
  interactive: MousePointerClick,
  animation: Box,
};

const JOB_ICON: Record<JobKind, typeof BookOpen> = {
  outline: GitBranchPlus,
  explain: BookOpen,
  expand: GitBranchPlus,
  visualize: WandSparkles,
};

/** Nodes already auto-explained this session (survives panel remounts). */
const autoStarted = new Set<string>();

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
  const learned = node.state === "learned";
  const ready = map.status === "ready";

  const start = async (kind: JobKind, call: () => Promise<{ jobId: string }>) => {
    try {
      const { jobId } = await call();
      track({ id: jobId, kind, nodeId: node.id });
    } catch (err) {
      toast.danger(errorMessage(err));
    }
  };

  // First open of a node without contents → explain it right away.
  const hasJobs = jobs.length > 0;
  useEffect(() => {
    if (!ready || node.contentCount > 0 || hasJobs || autoStarted.has(`${map.id}:${node.id}`)) return;
    autoStarted.add(`${map.id}:${node.id}`);
    const nodeId = node.id;
    api
      .explain(map.id, nodeId)
      .then(({ jobId }) => track({ id: jobId, kind: "explain", nodeId }))
      .catch((err) => toast.danger(errorMessage(err)));
  }, [ready, node.id, node.contentCount, hasJobs, map.id, track]);

  const toggleLearned = async (selected: boolean) => {
    const state = selected ? "learned" : "revealed";
    const optimistic: MapDetail = {
      ...map,
      learnedCount: map.learnedCount + (selected ? 1 : -1),
      nodes: map.nodes.map((n) => (n.id === node.id ? { ...n, state } : n)),
    };
    void mutate(keys.map(map.id), optimistic, { revalidate: false });
    try {
      const { revealed } = await api.setNodeState(map.id, node.id, state);
      await mutate(keys.map(map.id));
      void mutate(keys.maps);
      if (revealed.length) onRevealed(revealed);
    } catch (err) {
      toast.danger(errorMessage(err));
      void mutate(keys.map(map.id));
    }
  };

  return (
    <div className="mfm-fade flex h-full flex-col">
      <header className="flex items-start gap-1 px-5 pt-4">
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
        <Tip label={learned ? "已掌握" : "标记为已掌握"}>
          <ToggleButton
            isIconOnly
            aria-label="已掌握"
            className={learned ? "text-success" : ""}
            isSelected={learned}
            size="sm"
            onChange={toggleLearned}
          >
            <Check className="size-4" />
          </ToggleButton>
        </Tip>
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

      {node.summary && <p className="px-5 pt-1 text-sm text-muted">{node.summary}</p>}

      <div className="flex items-center gap-1 px-4 pt-3">
        <Tip label="展开子概念">
          <Button
            isIconOnly
            aria-label="展开子概念"
            isDisabled={!ready || jobs.some((j) => j.kind === "expand")}
            size="sm"
            variant="ghost"
            onPress={() => start("expand", () => api.expand(map.id, node.id))}
          >
            <GitBranchPlus className="size-4" />
          </Button>
        </Tip>
        <VisualizeButton
          isDisabled={!ready}
          onSubmit={(kind, hint) =>
            start("visualize", () => api.visualize(map.id, node.id, kind, hint))
          }
        />
      </div>

      {jobs.length > 0 && (contents?.length ?? 0) > 0 && (
        <div className="flex flex-col gap-2 px-5 pt-2">
          {jobs.map((j) => (
            <JobStrip key={j.id} job={j} />
          ))}
        </div>
      )}

      <div className="min-h-0 flex-1 px-4 pt-2">
        {contents && contents.length > 0 ? (
          <ContentTabs contents={contents} mapId={map.id} />
        ) : jobs.length > 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-4 px-6">
            <Spinner />
            <ActivityLines lines={jobs[0].lines} />
          </div>
        ) : contents ? (
          <div className="flex h-full items-center justify-center">
            <Tip label="讲解">
              <Button
                isIconOnly
                aria-label="讲解"
                isDisabled={!ready}
                variant="secondary"
                onPress={() => start("explain", () => api.explain(map.id, node.id))}
              >
                <BookOpen className="size-5" />
              </Button>
            </Tip>
          </div>
        ) : (
          <div className="flex h-full items-center justify-center">
            <Spinner />
          </div>
        )}
      </div>

      <QuestionInput
        isDisabled={!ready}
        onSubmit={(q) => start("explain", () => api.explain(map.id, node.id, q))}
      />
    </div>
  );
}

function JobStrip({ job }: { job: TrackedJob & { lines: string[] } }) {
  const Icon = JOB_ICON[job.kind];
  return (
    <div className="flex items-start gap-2 rounded-xl bg-surface-secondary px-3 py-2">
      <span className="flex items-center gap-1.5 pt-0.5">
        <Spinner size="sm" />
        <Icon className="size-3.5 text-muted" />
      </span>
      <ActivityLines lines={job.lines} max={3} />
    </div>
  );
}

function ContentTabs({ contents, mapId }: { contents: ContentDTO[]; mapId: string }) {
  const { mutate } = useSWRConfig();
  // Newest content wins until the user picks a tab for the current set.
  const [choice, setChoice] = useState<{ key: string; count: number } | null>(null);
  const [confirming, setConfirming] = useState<ContentDTO | null>(null);
  const last = contents[contents.length - 1];
  const selected =
    choice && choice.count === contents.length && contents.some((c) => c.id === choice.key)
      ? choice.key
      : last.id;
  const selectedContent = contents.find((c) => c.id === selected);

  const remove = async (content: ContentDTO) => {
    const key = keys.contents(mapId, content.nodeId);
    try {
      await mutate(
        key,
        async (prev?: ContentDTO[]) => {
          await api.deleteContent(mapId, content.id);
          return prev?.filter((c) => c.id !== content.id);
        },
        { revalidate: false },
      );
      void mutate(keys.map(mapId));
    } catch (err) {
      toast.danger(errorMessage(err));
    }
    setConfirming(null);
  };

  return (
    <>
      <Tabs
        className="flex h-full flex-col"
        selectedKey={selected}
        variant="secondary"
        onSelectionChange={(key) => setChoice({ key: String(key), count: contents.length })}
      >
        <div className="flex items-center gap-1">
          <Tabs.ListContainer className="min-w-0 flex-1 overflow-x-auto">
            <Tabs.List aria-label="内容" className="!min-w-0">
              {contents.map((c) => {
                const Icon = CONTENT_ICON[c.kind];
                return (
                  <Tabs.Tab key={c.id} id={c.id}>
                    <Icon className="size-3.5 shrink-0" />
                    <span className="max-w-36 truncate">{c.title}</span>
                    <Tabs.Indicator />
                  </Tabs.Tab>
                );
              })}
            </Tabs.List>
          </Tabs.ListContainer>
          <Tip label="删除">
            <Button
              isIconOnly
              aria-label="删除"
              className="text-muted"
              size="sm"
              variant="ghost"
              onPress={() => setConfirming(selectedContent ?? null)}
            >
              <Trash className="size-3.5" />
            </Button>
          </Tip>
        </div>
        {contents.map((c) => (
          <Tabs.Panel key={c.id} className="min-h-0 flex-1 pt-3" id={c.id}>
            {c.kind === "explanation" ? (
              <ScrollShadow className="h-full px-1 pb-6">
                <div className="mx-auto max-w-3xl">
                  <Markdown>{c.body}</Markdown>
                </div>
              </ScrollShadow>
            ) : (
              <div className="h-full pb-3">
                <SandboxFrame contentId={c.id} title={c.title} />
              </div>
            )}
          </Tabs.Panel>
        ))}
      </Tabs>

      <AlertDialog.Backdrop
        isOpen={confirming !== null}
        onOpenChange={(open) => !open && setConfirming(null)}
      >
        <AlertDialog.Container size="sm">
          <AlertDialog.Dialog>
            <AlertDialog.Header>
              <AlertDialog.Icon status="danger" />
              <AlertDialog.Heading>删除「{confirming?.title}」？</AlertDialog.Heading>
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
    </>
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
