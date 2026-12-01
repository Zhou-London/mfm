"use client";

import {
  Button,
  Input,
  Spinner,
  Tag,
  TagGroup,
  TextArea,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  toast,
} from "@heroui/react";
import { EyeOff, Network, Paperclip, Sparkles } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { useSWRConfig } from "swr";
import { api, errorMessage, keys } from "@/lib/api";
import type { MapMode } from "@/lib/contracts";

const ACCEPT = ".pdf,.md,.markdown,.txt,.docx,image/*";

interface Props {
  onCreated?: () => void;
}

export function CreateMapForm({ onCreated }: Props) {
  const router = useRouter();
  const { mutate } = useSWRConfig();
  const fileInput = useRef<HTMLInputElement>(null);
  const [topic, setTopic] = useState("");
  const [goal, setGoal] = useState("");
  const [mode, setMode] = useState<MapMode>("progressive");
  const [files, setFiles] = useState<File[]>([]);
  const [pending, setPending] = useState(false);

  const fileKey = (f: File, i: number) => `${i}:${f.name}`;

  const addFiles = (list: FileList | null) => {
    if (!list?.length) return;
    const incoming = Array.from(list);
    setFiles((prev) => [
      ...prev,
      ...incoming.filter((f) => !prev.some((p) => p.name === f.name && p.size === f.size)),
    ]);
  };

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!topic.trim() || pending) return;
    setPending(true);
    const form = new FormData();
    form.set("topic", topic.trim());
    form.set("goal", goal.trim());
    form.set("mode", mode);
    for (const f of files) form.append("files", f, f.name);
    try {
      const { map } = await api.createMap(form);
      await mutate(keys.map(map.id), map, { revalidate: false });
      void mutate(keys.maps);
      onCreated?.();
      router.push(`/m/${map.id}`);
    } catch (err) {
      toast.danger(errorMessage(err));
      setPending(false);
    }
  };

  return (
    <form className="flex w-full flex-col gap-3" onSubmit={submit}>
      <TextField
        aria-label="主题"
        autoFocus
        fullWidth
        isRequired
        name="topic"
        value={topic}
        onChange={setTopic}
      >
        <Input className="text-base" placeholder="想学什么？" />
      </TextField>
      <TextField aria-label="目标" fullWidth name="goal" value={goal} onChange={setGoal}>
        <TextArea placeholder="目标（可选）" rows={2} />
      </TextField>

      {files.length > 0 && (
        <TagGroup
          aria-label="资料"
          size="sm"
          onRemove={(removed) =>
            setFiles((prev) => prev.filter((f, i) => !removed.has(fileKey(f, i))))
          }
        >
          <TagGroup.List>
            {files.map((f, i) => (
              <Tag key={fileKey(f, i)} id={fileKey(f, i)} textValue={f.name}>
                {f.name}
              </Tag>
            ))}
          </TagGroup.List>
        </TagGroup>
      )}

      <div className="flex items-center gap-2">
        <input
          ref={fileInput}
          hidden
          multiple
          accept={ACCEPT}
          type="file"
          onChange={(e) => {
            addFiles(e.currentTarget.files);
            e.currentTarget.value = "";
          }}
        />
        <Tooltip delay={300}>
          <Button
            isIconOnly
            aria-label="附加资料"
            variant="tertiary"
            onPress={() => fileInput.current?.click()}
          >
            <Paperclip className="size-4" />
          </Button>
          <Tooltip.Content>附加资料</Tooltip.Content>
        </Tooltip>

        <ToggleButtonGroup
          disallowEmptySelection
          aria-label="展开方式"
          selectedKeys={[mode]}
          selectionMode="single"
          onSelectionChange={(keys) => {
            const next = [...keys][0];
            if (next) setMode(next as MapMode);
          }}
        >
          <Tooltip delay={300}>
            <ToggleButton isIconOnly aria-label="渐进展开" id="progressive">
              <EyeOff className="size-4" />
            </ToggleButton>
            <Tooltip.Content>渐进展开</Tooltip.Content>
          </Tooltip>
          <Tooltip delay={300}>
            <ToggleButton isIconOnly aria-label="完整导图" id="full">
              <ToggleButtonGroup.Separator />
              <Network className="size-4" />
            </ToggleButton>
            <Tooltip.Content>完整导图</Tooltip.Content>
          </Tooltip>
        </ToggleButtonGroup>

        <Button className="ml-auto" isDisabled={!topic.trim()} isPending={pending} type="submit">
          {({ isPending }) => (
            <>
              {isPending ? <Spinner color="current" size="sm" /> : <Sparkles className="size-4" />}
              生成
            </>
          )}
        </Button>
      </div>
    </form>
  );
}
