"use client";

import {
  AlertDialog,
  Button,
  ComboBox,
  Input,
  Label,
  ListBox,
  Modal,
  ScrollShadow,
  Select,
  Spinner,
  Switch,
  Tabs,
  Tag,
  TagGroup,
  TextArea,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  toast,
} from "@heroui/react";
import { RotateCcw, Save, Undo2 } from "lucide-react";
import { useState, useSyncExternalStore, type ReactNode } from "react";
import useSWR, { useSWRConfig } from "swr";
import { api, errorMessage, fetcher, keys } from "@/lib/api";
import {
  AGY_MFM_ARGS_PREVIEW,
  AGY_MODE_CHOICES,
  AGY_MODEL_CHOICES,
  AGY_PERMISSION_CHOICES,
  AGY_TOOL_PERMISSION_CHOICES,
  buildAgyUserArgs,
  buildUserArgs,
  EFFORT_CHOICES,
  MFM_ARGS_PREVIEW,
  MODEL_CHOICES,
  NEEDS_APPROVAL,
  PERMISSION_MODE_CHOICES,
  PERMISSION_PROMPT_CHOICES,
  quoteArg,
  TOOL_CHOICES,
  type AgentKind,
  type AgyCommandOptions,
  type AgyPermissionAction,
  type CommandOptions,
} from "@/lib/command";
import { PROMPT_NAMES, type PromptDTO, type PromptName, type SettingsBody, type SettingsDTO } from "@/lib/contracts";

const PROMPT_LABEL: Record<PromptName, string> = {
  system: "系统",
  outline: "生成导图",
  audit: "检查依赖",
  expand: "继续延伸",
  explain: "讲解",
  answer: "追问",
  overview: "总览",
  quiz: "测验",
  visualize: "可视化",
};

/** Select keys cannot be empty strings; this one stands for "flag omitted". */
const UNSET = "__unset__";

/* ---------- Dialog ---------- */

export function SettingsDialog({ isOpen, onOpenChange }: { isOpen: boolean; onOpenChange: (open: boolean) => void }) {
  // The command draft lives here so switching tabs keeps it; it is dropped when the dialog closes.
  const [draft, setDraft] = useState<SettingsBody | null>(null);
  const close = () => {
    setDraft(null);
    onOpenChange(false);
  };
  return (
    // Not dismissed by a stray click outside: Esc, the close button or 取消 close it on purpose.
    <Modal.Backdrop isDismissable={false} isOpen={isOpen} onOpenChange={(open) => (open ? onOpenChange(true) : close())}>
      <Modal.Container size="lg">
        <Modal.Dialog aria-label="设置" className="flex h-[min(860px,90vh)] flex-col p-0 sm:max-w-4xl">
          <Modal.CloseTrigger />
          <Tabs className="flex min-h-0 flex-1 flex-col px-6 pt-5">
            <Tabs.ListContainer className="max-w-xs">
              <Tabs.List aria-label="设置">
                <Tabs.Tab id="command">
                  命令
                  <Tabs.Indicator />
                </Tabs.Tab>
                <Tabs.Tab id="prompts">
                  提示词
                  <Tabs.Indicator />
                </Tabs.Tab>
              </Tabs.List>
            </Tabs.ListContainer>
            <Tabs.Panel className="flex min-h-0 flex-1 flex-col pt-4" id="command">
              <CommandSettings draft={draft} setDraft={setDraft} onDone={close} />
            </Tabs.Panel>
            <Tabs.Panel className="min-h-0 flex-1 pt-4 pb-5" id="prompts">
              <PromptEditor />
            </Tabs.Panel>
          </Tabs>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}

function Loading({ error }: { error: unknown }) {
  return (
    <div className="flex flex-1 items-center justify-center">
      {error ? <p className="text-sm text-danger">{errorMessage(error)}</p> : <Spinner />}
    </div>
  );
}

/* ---------- Command: `agy` or `claude`, a control per flag, live preview ---------- */

type DraftSetter = (update: (current: SettingsBody) => SettingsBody) => void;

function bodyOf(s: SettingsDTO): SettingsBody {
  return { agent: s.agent, claude: s.claude, agy: s.agy };
}

function CommandSettings({
  draft,
  setDraft,
  onDone,
}: {
  draft: SettingsBody | null;
  setDraft: (draft: SettingsBody | null) => void;
  onDone: () => void;
}) {
  const { data, error, mutate } = useSWR<SettingsDTO>(keys.settings, fetcher);
  if (!data) return <Loading error={error} />;
  const initial = bodyOf(data);
  return (
    <CommandForm
      draft={draft ?? initial}
      settings={data}
      update={(fn) => setDraft(fn(draft ?? initial))}
      onCancel={onDone}
      onSaved={async (saved) => {
        await mutate(saved, { revalidate: false });
        onDone();
      }}
    />
  );
}

function CommandForm({
  settings,
  draft,
  update,
  onSaved,
  onCancel,
}: {
  settings: SettingsDTO;
  draft: SettingsBody;
  update: DraftSetter;
  onSaved: (saved: SettingsDTO) => Promise<void>;
  onCancel: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const setClaude = <K extends keyof CommandOptions>(key: K, value: CommandOptions[K]) =>
    update((d) => ({ ...d, claude: { ...d.claude, [key]: value } }));
  const setAgy = <K extends keyof AgyCommandOptions>(key: K, value: AgyCommandOptions[K]) =>
    update((d) => ({ ...d, agy: { ...d.agy, [key]: value } }));

  // Tools written by hand in the config stay offered even after being deselected.
  const extraTools = [...settings.claude.tools, ...settings.claude.allowedTools];
  const [budgetText, setBudgetText] = useState(draft.claude.maxBudgetUsd === null ? "" : String(draft.claude.maxBudgetUsd));
  const budgetError = parseBudget(budgetText) === undefined;

  let activeArgs: string[] = [];
  let argsError: string | null = null;
  try {
    activeArgs = draft.agent === "agy" ? buildAgyUserArgs(draft.agy) : buildUserArgs(draft.claude);
  } catch (err) {
    argsError = (err as Error).message;
  }
  if (!argsError) {
    try {
      if (draft.agent === "agy") buildUserArgs(draft.claude);
      else buildAgyUserArgs(draft.agy);
    } catch (err) {
      const other = draft.agent === "agy" ? "Claude" : "Antigravity";
      argsError = `${other} 参数有误：${(err as Error).message}`;
    }
  }

  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const dirty = !same(draft, bodyOf(settings));
  const atDefault =
    draft.agent === "agy"
      ? same(draft.agy, settings.defaults.agy)
      : same(draft.claude, settings.defaults.claude);

  const previewHead =
    draft.agent === "agy"
      ? [settings.bins.agy, ...AGY_MFM_ARGS_PREVIEW]
      : [settings.bins.claude, ...MFM_ARGS_PREVIEW];

  const save = async () => {
    setSaving(true);
    try {
      await onSaved(await api.saveSettings(draft));
    } catch (err) {
      toast.danger(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <pre
        aria-label="最终命令"
        className="max-h-32 shrink-0 overflow-y-auto rounded-xl bg-surface-secondary px-4 py-3 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap"
      >
        <Args args={previewHead} className="text-muted" />{" "}
        <Args args={activeArgs.map(quoteArg)} className="text-foreground" />
        {argsError && <span className="block pt-1 text-danger">{argsError}</span>}
      </pre>

      <ScrollShadow className="min-h-0 flex-1 py-4">
        <div className="grid grid-cols-[minmax(0,11rem)_minmax(0,1fr)] items-center gap-x-6 gap-y-3 pr-1">
          <Flag label="Agent CLI">
            <ToggleButtonGroup
              disallowEmptySelection
              fullWidth
              aria-label="Agent CLI"
              selectedKeys={[draft.agent]}
              selectionMode="single"
              size="sm"
              onSelectionChange={(keys) => {
                const next = [...keys][0];
                if (next) update((d) => ({ ...d, agent: next as AgentKind }));
              }}
            >
              <ToggleButton id="agy">Antigravity (agy)</ToggleButton>
              <ToggleButton id="claude">
                <ToggleButtonGroup.Separator />
                Claude Code (claude)
              </ToggleButton>
            </ToggleButtonGroup>
          </Flag>

          {draft.agent === "agy" ? (
            <>
              <Flag label="模型">
                <ModelBox
                  allowEmpty
                  ariaLabel="模型"
                  choices={AGY_MODEL_CHOICES}
                  emptyPlaceholder="默认（跟随 agy 配置）"
                  value={draft.agy.model}
                  onChange={(v) => setAgy("model", v)}
                />
              </Flag>
              <Flag label="思考强度">
                <Choice
                  ariaLabel="思考强度"
                  choices={EFFORT_CHOICES}
                  unset
                  value={draft.agy.effort}
                  onChange={(v) => setAgy("effort", v as AgyCommandOptions["effort"])}
                />
              </Flag>
              <Flag label="自定义 Agent">
                <TextField
                  aria-label="自定义 Agent"
                  fullWidth
                  value={draft.agy.agent}
                  onChange={(v) => setAgy("agent", v)}
                >
                  <Input className="font-mono text-xs" placeholder="不设置" spellCheck={false} />
                </TextField>
              </Flag>
              <Flag label="执行模式">
                <Choice
                  ariaLabel="执行模式"
                  choices={AGY_MODE_CHOICES}
                  unset
                  value={draft.agy.mode}
                  onChange={(v) => setAgy("mode", v as AgyCommandOptions["mode"])}
                />
              </Flag>
              <Flag label="工具权限策略">
                <Choice
                  ariaLabel="工具权限策略"
                  choices={AGY_TOOL_PERMISSION_CHOICES}
                  unset
                  value={draft.agy.toolPermission}
                  onChange={(v) => setAgy("toolPermission", v as AgyCommandOptions["toolPermission"])}
                />
              </Flag>
              <Flag label="允许的额外权限">
                <AgyPermissions
                  ariaLabel="允许的额外权限"
                  value={draft.agy.allowedPermissions}
                  onChange={(v) => setAgy("allowedPermissions", v)}
                />
              </Flag>
              <Flag label="终端沙盒">
                <Toggle
                  ariaLabel="终端沙盒"
                  value={draft.agy.sandbox}
                  onChange={(v) => setAgy("sandbox", v)}
                />
              </Flag>
              <Flag label="跳过全部权限确认">
                <Toggle
                  ariaLabel="跳过全部权限确认"
                  value={draft.agy.dangerouslySkipPermissions}
                  onChange={(v) => setAgy("dangerouslySkipPermissions", v)}
                />
              </Flag>
              <Flag label="额外可访问目录">
                <TextField
                  aria-label="额外可访问目录"
                  fullWidth
                  value={draft.agy.addDir}
                  onChange={(v) => setAgy("addDir", v)}
                >
                  <Input className="font-mono text-xs" placeholder="不设置" spellCheck={false} />
                </TextField>
              </Flag>
              <Flag label="禁用技能与命令">
                <Toggle
                  ariaLabel="禁用技能与命令"
                  value={draft.agy.disableSlashCommands}
                  onChange={(v) => setAgy("disableSlashCommands", v)}
                />
              </Flag>
              <Flag label="其他参数">
                <TextField aria-label="其他参数" fullWidth value={draft.agy.extra} onChange={(v) => setAgy("extra", v)}>
                  <Input className="font-mono text-xs" placeholder="不设置" spellCheck={false} />
                </TextField>
              </Flag>
            </>
          ) : (
            <>
              <Flag label="模型">
                <ModelBox
                  ariaLabel="模型"
                  choices={MODEL_CHOICES}
                  value={draft.claude.model}
                  onChange={(v) => setClaude("model", v)}
                />
              </Flag>
              <Flag label="备用模型">
                <ModelBox
                  allowEmpty
                  ariaLabel="备用模型"
                  choices={MODEL_CHOICES}
                  value={draft.claude.fallbackModel}
                  onChange={(v) => setClaude("fallbackModel", v)}
                />
              </Flag>
              <Flag label="思考强度">
                <Choice
                  ariaLabel="思考强度"
                  choices={EFFORT_CHOICES}
                  unset
                  value={draft.claude.effort}
                  onChange={(v) => setClaude("effort", v as CommandOptions["effort"])}
                />
              </Flag>
              <Flag label="权限模式">
                <Choice
                  ariaLabel="权限模式"
                  choices={PERMISSION_MODE_CHOICES}
                  unset
                  value={draft.claude.permissionMode}
                  onChange={(v) => setClaude("permissionMode", v as CommandOptions["permissionMode"])}
                />
              </Flag>
              <Flag label="权限询问">
                <Choice
                  ariaLabel="权限询问"
                  choices={PERMISSION_PROMPT_CHOICES}
                  value={draft.claude.permissionPrompts}
                  onChange={(v) => setClaude("permissionPrompts", v as CommandOptions["permissionPrompts"])}
                />
              </Flag>
              <Flag label="可用工具">
                <Tools
                  ariaLabel="可用工具"
                  extra={extraTools}
                  value={draft.claude.tools}
                  onChange={(v) =>
                    update((d) => {
                      // A newly picked tool that asks for permission would be denied under --permission-prompts none.
                      const added = v.filter((t) => !d.claude.tools.includes(t) && NEEDS_APPROVAL.has(t));
                      return {
                        ...d,
                        claude: {
                          ...d.claude,
                          tools: v,
                          allowedTools: [...new Set([...d.claude.allowedTools, ...added])],
                        },
                      };
                    })
                  }
                />
              </Flag>
              <Flag label="免确认工具">
                <Tools
                  ariaLabel="免确认工具"
                  extra={extraTools}
                  value={draft.claude.allowedTools}
                  onChange={(v) => setClaude("allowedTools", v)}
                />
              </Flag>
              <Flag label="额外可访问目录">
                <TextField
                  aria-label="额外可访问目录"
                  fullWidth
                  value={draft.claude.addDir}
                  onChange={(v) => setClaude("addDir", v)}
                >
                  <Input className="font-mono text-xs" placeholder="不设置" spellCheck={false} />
                </TextField>
              </Flag>
              <Flag label="单次花费上限（美元）">
                <TextField
                  aria-label="单次花费上限（美元）"
                  fullWidth
                  isInvalid={budgetError}
                  value={budgetText}
                  onChange={(text) => {
                    setBudgetText(text);
                    const value = parseBudget(text);
                    if (value !== undefined) setClaude("maxBudgetUsd", value);
                  }}
                >
                  <Input className="font-mono text-xs" inputMode="decimal" placeholder="不设置" />
                </TextField>
              </Flag>
              <Flag label="不加载 MCP 服务">
                <Toggle
                  ariaLabel="不加载 MCP 服务"
                  value={draft.claude.strictMcpConfig}
                  onChange={(v) => setClaude("strictMcpConfig", v)}
                />
              </Flag>
              <Flag label="禁用技能与命令">
                <Toggle
                  ariaLabel="禁用技能与命令"
                  value={draft.claude.disableSlashCommands}
                  onChange={(v) => setClaude("disableSlashCommands", v)}
                />
              </Flag>
              <Flag label="其他参数">
                <TextField
                  aria-label="其他参数"
                  fullWidth
                  value={draft.claude.extra}
                  onChange={(v) => setClaude("extra", v)}
                >
                  <Input className="font-mono text-xs" placeholder="不设置" spellCheck={false} />
                </TextField>
              </Flag>
            </>
          )}
        </div>
      </ScrollShadow>

      <div className="flex shrink-0 items-center gap-2 border-t border-separator py-4">
        <Button
          isDisabled={atDefault}
          size="sm"
          variant="ghost"
          onPress={() => {
            if (draft.agent === "agy") {
              update((d) => ({ ...d, agy: settings.defaults.agy }));
            } else {
              update((d) => ({ ...d, claude: settings.defaults.claude }));
              setBudgetText("");
            }
          }}
        >
          <RotateCcw className="size-4" />
          恢复默认
        </Button>
        <Button className="ml-auto" size="sm" variant="tertiary" onPress={onCancel}>
          取消
        </Button>
        <Button
          isDisabled={!dirty || argsError !== null || budgetError || saving}
          size="sm"
          onPress={() => void save()}
        >
          <Save className="size-4" />
          保存
        </Button>
      </div>
    </>
  );
}

/** Arguments that wrap only between each other (short ones never split at a hyphen). */
function Args({ args, className }: { args: string[]; className: string }) {
  return (
    <span className={className}>
      {args.map((a, i) => (
        <span key={i}>
          {i > 0 && " "}
          <span className={a.length <= 60 ? "whitespace-nowrap" : undefined}>{a}</span>
        </span>
      ))}
    </span>
  );
}

/** One option of the command. Its flag is spelled out in the live command above the form. */
function Flag({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <div className="min-w-0 text-sm">{label}</div>
      <div className="min-w-0">{children}</div>
    </>
  );
}

function ModelBox({
  value,
  choices,
  onChange,
  ariaLabel,
  allowEmpty = false,
  emptyPlaceholder = "不设置",
}: {
  value: string;
  choices: readonly string[];
  onChange: (value: string) => void;
  ariaLabel: string;
  allowEmpty?: boolean;
  emptyPlaceholder?: string;
}) {
  return (
    <ComboBox
      allowsCustomValue
      aria-label={ariaLabel}
      fullWidth
      inputValue={value}
      menuTrigger="focus"
      selectedKey={choices.includes(value) ? value : null}
      onInputChange={(v) => onChange(v.trim())}
      onSelectionChange={(key) => key !== null && onChange(String(key))}
    >
      <ComboBox.InputGroup>
        <Input className="font-mono text-xs" placeholder={allowEmpty ? emptyPlaceholder : undefined} spellCheck={false} />
        <ComboBox.Trigger />
      </ComboBox.InputGroup>
      <ComboBox.Popover>
        <ListBox>
          {choices.map((m) => (
            <ListBox.Item key={m} className="font-mono text-xs" id={m} textValue={m}>
              {m}
              <ListBox.ItemIndicator />
            </ListBox.Item>
          ))}
        </ListBox>
      </ComboBox.Popover>
    </ComboBox>
  );
}

function Choice({
  value,
  choices,
  onChange,
  ariaLabel,
  unset = false,
}: {
  value: string;
  choices: readonly string[];
  onChange: (value: string) => void;
  ariaLabel: string;
  unset?: boolean;
}) {
  const items = unset ? [UNSET, ...choices] : [...choices];
  return (
    <Select
      aria-label={ariaLabel}
      fullWidth
      value={value === "" ? UNSET : value}
      onChange={(key) => key !== null && onChange(key === UNSET ? "" : String(key))}
    >
      <Select.Trigger>
        <Select.Value className="font-mono text-xs" />
        <Select.Indicator />
      </Select.Trigger>
      <Select.Popover>
        <ListBox>
          {items.map((c) => (
            <ListBox.Item key={c} className="font-mono text-xs" id={c} textValue={c === UNSET ? "不设置" : c}>
              {c === UNSET ? <span className="font-sans text-muted">不设置</span> : c}
              <ListBox.ItemIndicator />
            </ListBox.Item>
          ))}
        </ListBox>
      </Select.Popover>
    </Select>
  );
}

function Tools({
  value,
  extra,
  onChange,
  ariaLabel,
}: {
  value: string[];
  extra: string[];
  onChange: (value: string[]) => void;
  ariaLabel: string;
}) {
  const known = TOOL_CHOICES as readonly string[];
  const all = [...known, ...new Set([...extra, ...value].filter((t) => !known.includes(t)))];
  return (
    <TagGroup
      aria-label={ariaLabel}
      // Esc should close the dialog, not clear the selection.
      escapeKeyBehavior="none"
      selectedKeys={new Set(value)}
      selectionMode="multiple"
      size="sm"
      onSelectionChange={(keys) =>
        onChange(keys === "all" ? [...all] : all.filter((t) => (keys as Set<string>).has(t)))
      }
    >
      <TagGroup.List>
        {all.map((t) => (
          <Tag key={t} className="font-mono" id={t}>
            {t}
          </Tag>
        ))}
      </TagGroup.List>
    </TagGroup>
  );
}

function AgyPermissions({
  value,
  onChange,
  ariaLabel,
}: {
  value: AgyPermissionAction[];
  onChange: (value: AgyPermissionAction[]) => void;
  ariaLabel: string;
}) {
  const all = AGY_PERMISSION_CHOICES;
  return (
    <TagGroup
      aria-label={ariaLabel}
      escapeKeyBehavior="none"
      selectedKeys={new Set(value)}
      selectionMode="multiple"
      size="sm"
      onSelectionChange={(keys) =>
        onChange(keys === "all" ? [...all] : all.filter((p) => (keys as Set<string>).has(p)))
      }
    >
      <TagGroup.List>
        {all.map((p) => (
          <Tag key={p} className="font-mono" id={p}>
            {p}
          </Tag>
        ))}
      </TagGroup.List>
    </TagGroup>
  );
}

/** "" = not set (null); a positive number up to 10000 = value; anything else = undefined (invalid). */
function parseBudget(text: string): number | null | undefined {
  const t = text.trim();
  if (!t) return null;
  if (!/^\d+(\.\d+)?$/.test(t)) return undefined;
  const v = Number(t);
  return v > 0 && v <= 10_000 ? v : undefined;
}

function Toggle({ value, onChange, ariaLabel }: { value: boolean; onChange: (v: boolean) => void; ariaLabel: string }) {
  return (
    <Switch aria-label={ariaLabel} isSelected={value} onChange={onChange}>
      {/* Switch.Content is the part that is pressed; without it the switch is only a picture. */}
      <Switch.Content>
        <Switch.Control>
          <Switch.Thumb />
        </Switch.Control>
      </Switch.Content>
    </Switch>
  );
}

/* ---------- Prompt drafts: kept for the browser tab, across tab switches and closing the dialog ---------- */

type Drafts = Partial<Record<PromptName, string>>;
const DRAFTS_KEY = "mfm.promptDrafts";
const NO_DRAFTS: Drafts = {};
let draftsCache: Drafts | null = null;
const draftListeners = new Set<() => void>();

function readDrafts(): Drafts {
  if (draftsCache === null) {
    try {
      draftsCache = JSON.parse(sessionStorage.getItem(DRAFTS_KEY) ?? "{}") as Drafts;
    } catch {
      draftsCache = {};
    }
  }
  return draftsCache;
}

function writeDrafts(update: (d: Drafts) => Drafts) {
  draftsCache = update(readDrafts());
  sessionStorage.setItem(DRAFTS_KEY, JSON.stringify(draftsCache));
  draftListeners.forEach((l) => l());
}

function useDrafts(): Drafts {
  return useSyncExternalStore(
    (l) => {
      draftListeners.add(l);
      return () => draftListeners.delete(l);
    },
    readDrafts,
    () => NO_DRAFTS,
  );
}

const setDraft = (name: PromptName, value: string) => writeDrafts((d) => ({ ...d, [name]: value }));

/** Drop a draft; with `ifEquals`, only while it still holds that text (edits made meanwhile survive). */
function dropDraft(name: PromptName, ifEquals?: string) {
  writeDrafts((d) => {
    if (d[name] === undefined || (ifEquals !== undefined && d[name] !== ifEquals)) return d;
    const next = { ...d };
    delete next[name];
    return next;
  });
}

function PromptEditor() {
  const { mutate } = useSWRConfig();
  const [name, setName] = useState<PromptName>("system");
  const [confirmReset, setConfirmReset] = useState(false);
  const [busy, setBusy] = useState(false);
  const drafts = useDrafts();
  const { data, error } = useSWR<PromptDTO>(keys.prompt(name), fetcher);

  const draft = drafts[name];
  const dirty = data !== undefined && draft !== undefined && draft !== data.source;

  /** Save or reset `target`; the result is cached under its own key even if another prompt is open by then. */
  const run = async (target: PromptName, call: () => Promise<PromptDTO>, sentDraft?: string) => {
    setBusy(true);
    try {
      const result = await call();
      await mutate(keys.prompt(target), result, { revalidate: false });
      dropDraft(target, sentDraft);
      return true;
    } catch (err) {
      toast.danger(errorMessage(err));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const save = () => {
    if (busy || !dirty || draft === undefined) return;
    const target = name;
    void run(target, () => api.savePrompt(target, draft), draft);
  };

  return (
    <div className="flex h-full gap-5">
      <ListBox
        aria-label="提示词"
        className="w-36 shrink-0"
        disallowEmptySelection
        selectedKeys={[name]}
        selectionMode="single"
        onSelectionChange={(keys) => {
          const next = [...keys][0];
          if (next) setName(next as PromptName);
        }}
      >
        {PROMPT_NAMES.map((n) => (
          <ListBox.Item key={n} className="data-[selected=true]:bg-default" id={n} textValue={PROMPT_LABEL[n]}>
            <Label>{PROMPT_LABEL[n]}</Label>
            {drafts[n] !== undefined && (
              <span aria-label="未保存" className="ml-auto size-1.5 rounded-full bg-accent" />
            )}
          </ListBox.Item>
        ))}
      </ListBox>

      <div className="flex min-w-0 flex-1 flex-col gap-3">
        {data ? (
          <TextField
            aria-label={PROMPT_LABEL[name]}
            className="min-h-0 flex-1"
            fullWidth
            value={draft ?? data.source}
            onChange={(v) => (v === data.source ? dropDraft(name) : setDraft(name, v))}
          >
            <TextArea
              className="h-full resize-none font-mono text-[13px] leading-relaxed"
              spellCheck={false}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === "s") {
                  e.preventDefault();
                  save();
                }
              }}
            />
          </TextField>
        ) : (
          <Loading error={error} />
        )}

        <div className="flex items-center gap-2">
          <Button isDisabled={!dirty || busy} size="sm" onPress={save}>
            <Save className="size-4" />
            保存
          </Button>
          <Button isDisabled={!dirty || busy} size="sm" variant="ghost" onPress={() => dropDraft(name)}>
            <Undo2 className="size-4" />
            撤销修改
          </Button>
          <Button
            className="ml-auto"
            isDisabled={!data?.modified || busy}
            size="sm"
            variant="ghost"
            onPress={() => setConfirmReset(true)}
          >
            <RotateCcw className="size-4" />
            恢复默认
          </Button>
        </div>
      </div>

      <AlertDialog.Backdrop isOpen={confirmReset} onOpenChange={setConfirmReset}>
        <AlertDialog.Container size="sm">
          <AlertDialog.Dialog>
            <AlertDialog.Header>
              <AlertDialog.Icon status="warning" />
              <AlertDialog.Heading>将「{PROMPT_LABEL[name]}」恢复为默认？</AlertDialog.Heading>
            </AlertDialog.Header>
            <AlertDialog.Footer>
              <Button slot="close" variant="tertiary">
                取消
              </Button>
              <Button
                variant="danger"
                onPress={() => {
                  setConfirmReset(false);
                  const target = name;
                  void run(target, () => api.resetPrompt(target)).then((ok) => ok && dropDraft(target));
                }}
              >
                恢复默认
              </Button>
            </AlertDialog.Footer>
          </AlertDialog.Dialog>
        </AlertDialog.Container>
      </AlertDialog.Backdrop>
    </div>
  );
}
