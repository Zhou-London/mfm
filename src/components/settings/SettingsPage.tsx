"use client";

import {
  AlertDialog,
  Button,
  ComboBox,
  Description,
  Input,
  Label,
  ListBox,
  NumberField,
  Select,
  Spinner,
  Switch,
  Tabs,
  TextArea,
  TextField,
  toast,
} from "@heroui/react";
import { RotateCcw, Save, Undo2 } from "lucide-react";
import { useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import useSWR, { useSWRConfig } from "swr";
import { api, errorMessage, fetcher, keys } from "@/lib/api";
import {
  EFFORTS,
  MODEL_ALIASES,
  PERMISSIONS,
  PROMPT_NAMES,
  type PermissionKey,
  type PromptDTO,
  type PromptName,
  type SettingsBody,
  type SettingsDTO,
} from "@/lib/contracts";

const EFFORT_LABEL: Record<(typeof EFFORTS)[number], string> = {
  low: "低",
  medium: "中",
  high: "高",
  xhigh: "很高",
  max: "最高",
};

const PERMISSION_LABEL: Record<PermissionKey, string> = {
  readMaterials: "读取上传的资料",
  webSearch: "联网搜索",
  webFetch: "打开网页",
};

const PROMPT_LABEL: Record<PromptName, string> = {
  system: "系统",
  outline: "生成导图",
  expand: "拆分子概念",
  explain: "讲解",
  visualize: "可视化",
};

/* ---------- Settings: each change saves at once ---------- */

type Update = (current: SettingsBody) => SettingsBody;

const toBody = (s: SettingsDTO): SettingsBody => ({ claude: s.claude, permissions: s.permissions });

function useSettings() {
  const swr = useSWR<SettingsDTO>(keys.settings, fetcher);
  /** Built from the latest cached value, so quick successive changes never drop each other. */
  const save = async (update: Update) => {
    try {
      await swr.mutate(
        async (current) => (current ? api.saveSettings(update(toBody(current))) : current),
        {
          optimisticData: (current) => (current ? { ...current, ...update(toBody(current)) } : current!),
          rollbackOnError: false,
          revalidate: false,
        },
      );
    } catch (err) {
      toast.danger(errorMessage(err));
      void swr.mutate(); // back to what is actually on disk
    }
  };
  return { settings: swr.data, error: swr.error, save };
}

/* ---------- Prompt drafts: kept for the browser tab, across tab switches and navigation ---------- */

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

/* ---------- Page ---------- */

export function SettingsPage() {
  const { settings, error, save } = useSettings();

  return (
    <Tabs className="flex h-full flex-col px-8 pt-6">
      <Tabs.ListContainer className="max-w-md">
        <Tabs.List aria-label="设置">
          <Tabs.Tab id="model">
            模型
            <Tabs.Indicator />
          </Tabs.Tab>
          <Tabs.Tab id="permissions">
            权限
            <Tabs.Indicator />
          </Tabs.Tab>
          <Tabs.Tab id="prompts">
            提示词
            <Tabs.Indicator />
          </Tabs.Tab>
        </Tabs.List>
      </Tabs.ListContainer>

      <Tabs.Panel className="pt-6" id="model">
        {settings ? (
          // Remounts when the saved values change (including a failed save), so the inputs show the truth.
          <ModelSettings key={`${settings.claude.model}\n${settings.claude.bin}`} save={save} settings={settings} />
        ) : (
          <Loading error={error} />
        )}
      </Tabs.Panel>
      <Tabs.Panel className="pt-6" id="permissions">
        {settings ? <PermissionSettings save={save} settings={settings} /> : <Loading error={error} />}
      </Tabs.Panel>
      <Tabs.Panel className="min-h-0 flex-1 pt-6 pb-6" id="prompts">
        <PromptEditor />
      </Tabs.Panel>
    </Tabs>
  );
}

function Loading({ error }: { error: unknown }) {
  return error ? <p className="text-sm text-danger">{errorMessage(error)}</p> : <Spinner />;
}

type SectionProps = { settings: SettingsDTO; save: (update: Update) => Promise<void> };

function ModelSettings({ settings, save }: SectionProps) {
  const { claude } = settings;
  const setClaude = (patch: Partial<SettingsBody["claude"]>) =>
    save((s) => ({ ...s, claude: { ...s.claude, ...patch } }));

  const [model, setModel] = useState(claude.model);
  const [bin, setBin] = useState(claude.bin);
  /** Last values sent, so selection, Enter and blur committing the same text save once. */
  const sent = useRef({ model: claude.model, bin: claude.bin });

  const commitModel = (value: string) => {
    const next = value.trim();
    if (!next) return setModel(sent.current.model);
    setModel(next);
    if (next === sent.current.model) return;
    sent.current.model = next;
    void setClaude({ model: next });
  };
  const commitBin = (value: string) => {
    const next = value.trim();
    if (!next) return setBin(sent.current.bin);
    if (next === sent.current.bin) return;
    sent.current.bin = next;
    void setClaude({ bin: next });
  };
  /** Enter commits typed text; when a list option is highlighted, picking it (onSelectionChange) commits instead. */
  const onEnter = (e: KeyboardEvent<HTMLInputElement>, commit: (value: string) => void) => {
    if (e.key !== "Enter" || e.currentTarget.getAttribute("aria-activedescendant")) return;
    commit(e.currentTarget.value);
  };

  return (
    <div className="flex max-w-md flex-col gap-6">
      <ComboBox
        allowsCustomValue
        fullWidth
        inputValue={model}
        menuTrigger="focus"
        selectedKey={(MODEL_ALIASES as readonly string[]).includes(model) ? model : null}
        onInputChange={setModel}
        onSelectionChange={(key) => key !== null && commitModel(String(key))}
      >
        <Label>模型</Label>
        <ComboBox.InputGroup>
          <Input onBlur={(e) => commitModel(e.currentTarget.value)} onKeyDown={(e) => onEnter(e, commitModel)} />
          <ComboBox.Trigger />
        </ComboBox.InputGroup>
        {settings.envModel && (
          <Description>当前被环境变量 MFM_CLAUDE_MODEL={settings.envModel} 覆盖</Description>
        )}
        <ComboBox.Popover>
          <ListBox>
            {MODEL_ALIASES.map((m) => (
              <ListBox.Item key={m} id={m} textValue={m}>
                {m}
                <ListBox.ItemIndicator />
              </ListBox.Item>
            ))}
          </ListBox>
        </ComboBox.Popover>
      </ComboBox>

      <Select
        fullWidth
        value={claude.effort}
        onChange={(value) =>
          value && value !== claude.effort && setClaude({ effort: value as SettingsBody["claude"]["effort"] })
        }
      >
        <Label>思考强度</Label>
        <Select.Trigger>
          <Select.Value />
          <Select.Indicator />
        </Select.Trigger>
        <Select.Popover>
          <ListBox>
            {EFFORTS.map((e) => (
              <ListBox.Item key={e} id={e} textValue={EFFORT_LABEL[e]}>
                {EFFORT_LABEL[e]}
                <ListBox.ItemIndicator />
              </ListBox.Item>
            ))}
          </ListBox>
        </Select.Popover>
      </Select>

      <NumberField
        fullWidth
        maxValue={7200}
        minValue={30}
        value={claude.timeoutSec}
        onChange={(value) => {
          if (Number.isFinite(value) && value !== claude.timeoutSec) void setClaude({ timeoutSec: Math.round(value) });
        }}
      >
        <Label>单次超时（秒）</Label>
        <NumberField.Group>
          <NumberField.DecrementButton />
          <NumberField.Input />
          <NumberField.IncrementButton />
        </NumberField.Group>
      </NumberField>

      <TextField fullWidth value={bin} onChange={setBin}>
        <Label>Claude 命令</Label>
        <Input
          className="font-mono"
          onBlur={(e) => commitBin(e.currentTarget.value)}
          onKeyDown={(e) => onEnter(e, commitBin)}
        />
      </TextField>
    </div>
  );
}

function PermissionSettings({ settings, save }: SectionProps) {
  return (
    <div className="flex max-w-md flex-col gap-5">
      {(Object.keys(PERMISSIONS) as PermissionKey[]).map((key) => (
        <Switch
          key={key}
          isSelected={settings.permissions[key]}
          onChange={(on) => save((s) => ({ ...s, permissions: { ...s.permissions, [key]: on } }))}
        >
          <Switch.Control>
            <Switch.Thumb />
          </Switch.Control>
          <Switch.Content>
            <Label>{PERMISSION_LABEL[key]}</Label>
            <Description className="font-mono text-xs">{PERMISSIONS[key].join(" · ")}</Description>
          </Switch.Content>
        </Switch>
      ))}
    </div>
  );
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
    } catch (err) {
      toast.danger(errorMessage(err));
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
    <div className="flex h-full gap-6">
      <ListBox
        aria-label="提示词"
        className="w-40 shrink-0"
        disallowEmptySelection
        selectedKeys={[name]}
        selectionMode="single"
        onSelectionChange={(keys) => {
          const next = [...keys][0];
          if (next) setName(next as PromptName);
        }}
      >
        {PROMPT_NAMES.map((n) => (
          <ListBox.Item
            key={n}
            className="data-[selected=true]:bg-default"
            id={n}
            textValue={PROMPT_LABEL[n]}
          >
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
          <div className="flex flex-1 items-center justify-center">
            <Loading error={error} />
          </div>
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
                  void run(target, () => api.resetPrompt(target)).then(() => dropDraft(target));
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
