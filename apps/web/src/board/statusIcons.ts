import {
  Check,
  Circle,
  Clock,
  Image,
  LoaderCircle,
  type LucideIcon,
  Pencil,
  TriangleAlert,
} from "lucide-react";
import type { ShotStatus } from "./shotState.ts";

export const STATUS_ICON: Record<ShotStatus, LucideIcon> = {
  idle: Circle,
  queued: Clock,
  generating: LoaderCircle,
  ready: Image,
  approved: Check,
  error: TriangleAlert,
  fix: Pencil,
};
