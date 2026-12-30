// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { showToast, Toaster } from "../src/lib/toast.tsx";

const show = (toast: Parameters<typeof showToast>[0]) => act(() => showToast(toast));
const pass = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const card = (text: string) => screen.queryByText(text)?.closest<HTMLElement>("[data-kind]");

beforeEach(() => {
  vi.useFakeTimers();
  render(<Toaster />);
});

afterEach(() => {
  // The list outlives the component, so nothing may be left for the next test.
  for (const button of screen.queryAllByRole("button", { name: "Закрити сповіщення" })) {
    fireEvent.click(button);
  }
  cleanup();
  vi.useRealTimers();
});

it.each([
  ["success", "status", "lucide-circle-check"],
  ["info", "status", "lucide-info"],
  ["error", "alert", "lucide-circle-alert"],
] as const)("shows %s with its own role and icon", (kind, role, icon) => {
  show({ kind, text: "Новина" });
  expect(screen.getByRole(role).textContent).toBe("Новина");
  expect(card("Новина")?.querySelector(`.${icon}`)).toBeTruthy();
});

it("hides news after a while, later with an action, and an error never", () => {
  show({ kind: "info", text: "Без дії" });
  show({ kind: "success", text: "З дією", action: { label: "Повернути", run: () => {} } });
  show({ kind: "error", text: "Помилка" });

  pass(5000);
  expect([card("Без дії"), !!card("З дією"), !!card("Помилка")]).toEqual([undefined, true, true]);
  pass(3000);
  expect([card("З дією"), !!card("Помилка")]).toEqual([undefined, true]);
  pass(600_000);
  expect(card("Помилка")).toBeTruthy();
});

it("waits while the pointer or the focus is on it", () => {
  show({ kind: "info", text: "Новина" });
  const shown = card("Новина") as HTMLElement;

  fireEvent.pointerEnter(shown);
  fireEvent.focus(screen.getByRole("button", { name: "Закрити сповіщення" }));
  fireEvent.pointerLeave(shown);
  pass(20_000);
  expect(card("Новина")).toBeTruthy();

  fireEvent.blur(screen.getByRole("button", { name: "Закрити сповіщення" }));
  pass(5000);
  expect(card("Новина")).toBeUndefined();
});

it("runs the action once and closes", () => {
  const run = vi.fn();
  show({ kind: "success", text: "Новина", action: { label: "Повернути", run } });

  const button = screen.getByRole("button", { name: "Повернути" });
  act(() => {
    button.click();
    button.click();
  });
  expect(run).toHaveBeenCalledTimes(1);
  expect(card("Новина")).toBeUndefined();
});

it("does not repeat itself, replaces old news and shows three at most", () => {
  show({ kind: "info", text: "Перша" });
  show({ kind: "info", text: "Перша" });
  expect(screen.getAllByText("Перша")).toHaveLength(1);

  show({ kind: "success", text: "В архіві", about: "scene-1" });
  show({ kind: "error", text: "Не вийшло", about: "scene-1" });
  expect(card("В архіві")).toBeUndefined();

  show({ kind: "info", text: "Друга" });
  show({ kind: "info", text: "Третя" });
  expect(document.querySelectorAll("[data-kind]")).toHaveLength(3);
  expect(card("Перша")).toBeUndefined();
});
