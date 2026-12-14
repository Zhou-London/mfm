"use client";

import {
  AlertDialog,
  Button,
  Dropdown,
  Input,
  Label,
  Modal,
  ProgressBar,
  ScrollShadow,
  Spinner,
  TextField,
  Tooltip,
  toast,
} from "@heroui/react";
import {
  CircleExclamationPoint,
  Ellipsis,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  RotateCw,
  Settings,
  Trash,
} from "lucide-react";
import NextLink from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import { useSWRConfig } from "swr";
import { SettingsDialog } from "@/components/settings/SettingsDialog";
import { CreateMapForm } from "@/components/shell/CreateMapForm";
import { useMaps } from "@/hooks/useData";
import { api, errorMessage, keys } from "@/lib/api";
import type { MapSummary } from "@/lib/contracts";

type MapAction = "rename" | "regenerate" | "delete";
type DialogState = { kind: MapAction; map: MapSummary } | null;

export function Sidebar() {
  const pathname = usePathname();
  const activeId = /^\/m\/([^/]+)/.exec(pathname)?.[1] ?? null;
  const { data: maps } = useMaps();
  const [collapsed, setCollapsed] = useState(false);
  const [creating, setCreating] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [dialog, setDialog] = useState<DialogState>(null);

  return (
    <>
      <aside
        className={`flex shrink-0 flex-col border-r border-separator bg-background transition-[width] duration-200 ${
          collapsed ? "w-14" : "w-64"
        }`}
      >
        <div
          className={`flex h-14 items-center gap-1 px-2 ${collapsed ? "flex-col justify-center pt-2" : ""}`}
        >
          {!collapsed && <span className="px-2 text-sm font-semibold tracking-wide">MFM</span>}
          <IconAction
            className={collapsed ? "" : "ml-auto"}
            label="新建导图"
            onPress={() => setCreating(true)}
          >
            <Plus className="size-4" />
          </IconAction>
          <IconAction label="设置" onPress={() => setSettingsOpen(true)}>
            <Settings className="size-4" />
          </IconAction>
          <IconAction
            label={collapsed ? "展开侧栏" : "收起侧栏"}
            onPress={() => setCollapsed((c) => !c)}
          >
            {collapsed ? (
              <PanelLeftOpen className="size-4" />
            ) : (
              <PanelLeftClose className="size-4" />
            )}
          </IconAction>
        </div>

        {!collapsed && (
          <ScrollShadow hideScrollBar className="min-h-0 flex-1 px-2 pb-3">
            <nav aria-label="导图" className="flex flex-col gap-0.5">
              {maps?.map((m) => (
                <MapRow
                  key={m.id}
                  active={m.id === activeId}
                  map={m}
                  onAction={(kind) => setDialog({ kind, map: m })}
                />
              ))}
            </nav>
          </ScrollShadow>
        )}
      </aside>

      <Modal.Backdrop isOpen={creating} onOpenChange={setCreating}>
        <Modal.Container size="md">
          <Modal.Dialog aria-label="新建导图">
            <Modal.Body className="p-1">
              <CreateMapForm onCreated={() => setCreating(false)} />
            </Modal.Body>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>

      <SettingsDialog isOpen={settingsOpen} onOpenChange={setSettingsOpen} />

      <RenameDialog
        map={dialog?.kind === "rename" ? dialog.map : null}
        onClose={() => setDialog(null)}
      />
      <RegenerateDialog
        map={dialog?.kind === "regenerate" ? dialog.map : null}
        onClose={() => setDialog(null)}
      />
      <DeleteDialog
        activeId={activeId}
        map={dialog?.kind === "delete" ? dialog.map : null}
        onClose={() => setDialog(null)}
      />
    </>
  );
}

function IconAction({
  label,
  onPress,
  children,
  className,
  variant = "ghost",
}: {
  label: string;
  onPress: () => void;
  children: ReactNode;
  className?: string;
  variant?: "ghost" | "secondary";
}) {
  return (
    <Tooltip delay={400}>
      <Button
        isIconOnly
        aria-label={label}
        className={className}
        size="sm"
        variant={variant}
        onPress={onPress}
      >
        {children}
      </Button>
      <Tooltip.Content placement="right">{label}</Tooltip.Content>
    </Tooltip>
  );
}

function MapRow({
  map,
  active,
  onAction,
}: {
  map: MapSummary;
  active: boolean;
  onAction: (kind: MapAction) => void;
}) {
  const title = map.title || map.topic;
  return (
    <div className="group relative">
      <NextLink
        aria-current={active ? "page" : undefined}
        className={`flex flex-col gap-1.5 rounded-xl py-2 pr-9 pl-3 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent ${
          active ? "bg-surface shadow-surface" : "hover:bg-default/60"
        }`}
        href={`/m/${map.id}`}
      >
        <span className="flex min-w-0 items-center gap-2 text-sm">
          {map.status === "generating" && <Spinner className="shrink-0" size="sm" />}
          {map.status === "error" && (
            <CircleExclamationPoint aria-label="生成失败" className="size-4 shrink-0 text-danger" />
          )}
          <span className="truncate">{title}</span>
        </span>
        {map.starTotal > 0 && (
          <ProgressBar
            aria-label="星星"
            color="warning"
            maxValue={map.starTotal}
            size="sm"
            value={map.stars}
          >
            <ProgressBar.Track>
              <ProgressBar.Fill />
            </ProgressBar.Track>
          </ProgressBar>
        )}
      </NextLink>
      <Dropdown>
        <Button
          isIconOnly
          aria-label="更多"
          className="absolute top-1.5 right-1 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 data-[pressed=true]:opacity-100"
          size="sm"
          variant="ghost"
        >
          <Ellipsis className="size-4" />
        </Button>
        <Dropdown.Popover placement="bottom end">
          <Dropdown.Menu
            disabledKeys={map.status === "generating" ? ["regenerate"] : []}
            onAction={(key) => onAction(key as MapAction)}
          >
            <Dropdown.Item id="rename" textValue="重命名">
              <Pencil className="size-4 shrink-0 text-muted" />
              <Label>重命名</Label>
            </Dropdown.Item>
            <Dropdown.Item id="regenerate" textValue="重新生成">
              <RotateCw className="size-4 shrink-0 text-muted" />
              <Label>重新生成</Label>
            </Dropdown.Item>
            <Dropdown.Item id="delete" textValue="删除" variant="danger">
              <Trash className="size-4 shrink-0 text-danger" />
              <Label>删除</Label>
            </Dropdown.Item>
          </Dropdown.Menu>
        </Dropdown.Popover>
      </Dropdown>
    </div>
  );
}

function RenameDialog({ map, onClose }: { map: MapSummary | null; onClose: () => void }) {
  return (
    <Modal.Backdrop isOpen={map !== null} onOpenChange={(open) => !open && onClose()}>
      <Modal.Container size="sm">
        <Modal.Dialog aria-label="重命名">
          {map && <RenameForm key={map.id} map={map} onClose={onClose} />}
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}

function RenameForm({ map, onClose }: { map: MapSummary; onClose: () => void }) {
  const { mutate } = useSWRConfig();
  const [title, setTitle] = useState(map.title || map.topic);
  const [pending, setPending] = useState(false);

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!title.trim()) return;
    setPending(true);
    try {
      const detail = await api.patchMap(map.id, { title: title.trim() });
      await mutate(keys.map(map.id), detail, { revalidate: false });
      await mutate(keys.maps);
      onClose();
    } catch (err) {
      toast.danger(errorMessage(err));
      setPending(false);
    }
  };

  return (
    <form className="flex items-center gap-2" onSubmit={submit}>
      <TextField autoFocus fullWidth aria-label="标题" value={title} onChange={setTitle}>
        <Input />
      </TextField>
      <Button isDisabled={!title.trim()} isPending={pending} type="submit">
        保存
      </Button>
    </form>
  );
}

function RegenerateDialog({ map, onClose }: { map: MapSummary | null; onClose: () => void }) {
  const { mutate } = useSWRConfig();
  const [pending, setPending] = useState(false);

  const confirm = async () => {
    if (!map) return;
    setPending(true);
    try {
      await api.regenerate(map.id);
      // The open workspace picks the running job up from the refreshed map.
      await Promise.all([mutate(keys.map(map.id)), mutate(keys.maps)]);
      onClose();
    } catch (err) {
      toast.danger(errorMessage(err));
    } finally {
      setPending(false);
    }
  };

  return (
    <AlertDialog.Backdrop isOpen={map !== null} onOpenChange={(open) => !open && onClose()}>
      <AlertDialog.Container size="sm">
        <AlertDialog.Dialog>
          <AlertDialog.Header>
            <AlertDialog.Icon status="warning" />
            <AlertDialog.Heading>重新生成「{map?.title || map?.topic}」？</AlertDialog.Heading>
          </AlertDialog.Header>
          <AlertDialog.Body>现有的节点、讲解和学习进度都会被清除。</AlertDialog.Body>
          <AlertDialog.Footer>
            <Button slot="close" variant="tertiary">
              取消
            </Button>
            <Button isPending={pending} variant="danger" onPress={confirm}>
              重新生成
            </Button>
          </AlertDialog.Footer>
        </AlertDialog.Dialog>
      </AlertDialog.Container>
    </AlertDialog.Backdrop>
  );
}

function DeleteDialog({
  map,
  activeId,
  onClose,
}: {
  map: MapSummary | null;
  activeId: string | null;
  onClose: () => void;
}) {
  const router = useRouter();
  const { mutate } = useSWRConfig();
  const [pending, setPending] = useState(false);

  const confirm = async () => {
    if (!map) return;
    setPending(true);
    try {
      await api.deleteMap(map.id);
      await mutate(keys.maps);
      if (map.id === activeId) router.push("/");
      onClose();
    } catch (err) {
      toast.danger(errorMessage(err));
    } finally {
      setPending(false);
    }
  };

  return (
    <AlertDialog.Backdrop isOpen={map !== null} onOpenChange={(open) => !open && onClose()}>
      <AlertDialog.Container size="sm">
        <AlertDialog.Dialog>
          <AlertDialog.Header>
            <AlertDialog.Icon status="danger" />
            <AlertDialog.Heading>删除「{map?.title || map?.topic}」？</AlertDialog.Heading>
          </AlertDialog.Header>
          <AlertDialog.Footer>
            <Button slot="close" variant="tertiary">
              取消
            </Button>
            <Button isPending={pending} variant="danger" onPress={confirm}>
              删除
            </Button>
          </AlertDialog.Footer>
        </AlertDialog.Dialog>
      </AlertDialog.Container>
    </AlertDialog.Backdrop>
  );
}
