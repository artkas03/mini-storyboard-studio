import type { Model } from "@storyboard/shared";
import { useQuery } from "@tanstack/react-query";
import { Check, ChevronDown, Pencil, Plus, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { errorMessage } from "../api.ts";
import { cn } from "../lib/cn.ts";
import { modelsQuery } from "../store/queries.ts";
import { useDeleteModel } from "../store/useModels.ts";
import { TEXTS } from "../texts.ts";
import { Dialog } from "../ui/dialog.tsx";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "../ui/menu.tsx";
import { DeleteModelDialog } from "./DeleteModelDialog.tsx";
import { ModelDialog } from "./ModelDialog.tsx";

export interface ControlProps {
  id: string;
  "aria-describedby": string;
  "aria-invalid": boolean;
}

interface ModelFieldProps extends ControlProps {
  /** Undefined until the settings are read, null for no model. */
  value: string | null | undefined;
  /** The models in the saved settings cannot be deleted. */
  usedIds: readonly (string | null)[];
  onChange: (id: string) => void;
  /** Without it a model has to be chosen. */
  onChooseNone?: () => void;
  onDeleted: (id: string) => void;
}

const ICON_ITEM = "size-8 shrink-0 justify-center p-0 text-muted-foreground";

export function ModelField(props: ModelFieldProps) {
  const { value, usedIds, onChange, onChooseNone, onDeleted, ...control } = props;
  const { data: models, error, refetch } = useQuery(modelsQuery);
  const { mutate: remove } = useDeleteModel();
  const [editing, setEditing] = useState<{ model: Model | null } | null>(null);
  const [deleting, setDeleting] = useState<Model | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const current = models?.find(({ id }) => id === value);
  const placeholder = value === null ? TEXTS.models.none : TEXTS.models.choose;

  return (
    <>
      <Menu modal={false} onOpenChange={(isOpen) => isOpen && error && void refetch()}>
        <MenuTrigger asChild>
          <button
            {...control}
            className="field flex h-11 w-64 shrink-0 items-center gap-2 py-0 text-left max-[560px]:w-44"
            disabled={value === undefined || (!models && !error)}
            ref={trigger}
            type="button"
          >
            <span className="min-w-0 flex-1">
              {current ? <ModelName model={current} /> : models && placeholder}
            </span>
            <ChevronDown aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          </button>
        </MenuTrigger>
        <MenuContent
          className="menu z-50 w-80 rounded-lg border bg-popover p-1 shadow-xl outline-none"
          onCloseAutoFocus={(event) => (editing || deleting) && event.preventDefault()}
        >
          <div className="max-h-72 overflow-y-auto">
            {!models && error && <p className="px-2 py-2 text-[13px]">{errorMessage(error)}</p>}
            {onChooseNone && (
              <MenuItem
                aria-checked={value === null}
                className="min-h-11"
                onSelect={onChooseNone}
                role="menuitemradio"
              >
                <Check aria-hidden className={cn("shrink-0", value !== null && "invisible")} />
                {TEXTS.models.none}
              </MenuItem>
            )}
            {models?.map((model) => (
              <div className="flex items-center" key={model.id}>
                <MenuItem
                  aria-checked={model.id === value}
                  className="min-h-11 min-w-0 flex-1"
                  onSelect={() => onChange(model.id)}
                  role="menuitemradio"
                >
                  <Check
                    aria-hidden
                    className={cn("shrink-0", model.id !== value && "invisible")}
                  />
                  <ModelName model={model} />
                </MenuItem>
                <MenuItem
                  aria-label={TEXTS.models.editLabel(model.title)}
                  className={cn(ICON_ITEM, usedIds.includes(model.id) && "mr-8")}
                  onSelect={() => setEditing({ model })}
                  title={TEXTS.models.editLabel(model.title)}
                >
                  <Pencil aria-hidden />
                </MenuItem>
                {!usedIds.includes(model.id) && (
                  <MenuItem
                    aria-label={TEXTS.models.delete(model.title)}
                    className={cn(ICON_ITEM, "data-highlighted:text-destructive")}
                    onSelect={() => setDeleting(model)}
                    title={TEXTS.models.delete(model.title)}
                  >
                    <Trash2 aria-hidden />
                  </MenuItem>
                )}
              </div>
            ))}
          </div>
          <div className="mt-1 border-t pt-1">
            <MenuItem onSelect={() => setEditing({ model: null })}>
              <Plus aria-hidden />
              {TEXTS.models.add}
            </MenuItem>
          </div>
        </MenuContent>
      </Menu>
      <Dialog onOpenChange={(isOpen) => !isOpen && setEditing(null)} open={editing !== null}>
        {editing && (
          <ModelDialog
            {...editing}
            getNextFocus={() => trigger.current}
            isInUse={editing.model !== null && usedIds.includes(editing.model.id)}
            onClose={() => setEditing(null)}
            onSaved={({ id }) => editing.model === null && onChange(id)}
          />
        )}
      </Dialog>
      <DeleteModelDialog
        getNextFocus={() => trigger.current}
        model={deleting}
        onClose={() => setDeleting(null)}
        onDelete={(model) => remove(model, { onSuccess: () => onDeleted(model.id) })}
      />
    </>
  );
}

function ModelName({ model: { title, name } }: { model: Model }) {
  return (
    <span className="block min-w-0">
      <span className="block truncate text-sm leading-4.5">{title}</span>
      <span className="block truncate text-xs leading-4 text-muted-foreground">{name}</span>
    </span>
  );
}
