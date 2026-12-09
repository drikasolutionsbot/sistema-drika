import { useEffect, useState } from "react";
import { ShieldAlert, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";

const BLOCKED_CTRL_SHIFT_KEYS = new Set(["i", "j", "c", "k", "e"]);

export const AntiInspectGuard = () => {
  const [devToolsDetected, setDevToolsDetected] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || import.meta.env.MODE === "test") return;

    const handleContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      const key = (e.key || "").toLowerCase();
      const isF12 = e.key === "F12" || e.keyCode === 123;
      const isWinDevTools = e.ctrlKey && e.shiftKey && BLOCKED_CTRL_SHIFT_KEYS.has(key);
      const isMacDevTools = e.metaKey && e.altKey && BLOCKED_CTRL_SHIFT_KEYS.has(key);
      const isViewSource =
        (e.ctrlKey && !e.shiftKey && !e.altKey && key === "u") ||
        (e.metaKey && !e.shiftKey && key === "u");

      if (isF12 || isWinDevTools || isMacDevTools || isViewSource) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    window.addEventListener("contextmenu", handleContextMenu, { capture: true });
    window.addEventListener("keydown", handleKeyDown, { capture: true });

    let intervalId: number | undefined;
    if (import.meta.env.PROD) {
      const triggerLockout = () => {
        try {
          console.clear();
        } catch {
          // ignore
        }
        setDevToolsDetected(true);
      };

      const checkConsoleBait = () => {
        const probe = new Image();
        Object.defineProperty(probe, "id", {
          get() {
            triggerLockout();
            return "";
          },
        });
        console.debug(probe);
      };

      const checkDebuggerTiming = () => {
        const start = performance.now();
        // eslint-disable-next-line no-debugger
        debugger;
        if (performance.now() - start > 120) {
          triggerLockout();
        }
      };

      checkConsoleBait();
      intervalId = window.setInterval(() => {
        checkConsoleBait();
        checkDebuggerTiming();
      }, 600);
    }

    return () => {
      window.removeEventListener("contextmenu", handleContextMenu, { capture: true });
      window.removeEventListener("keydown", handleKeyDown, { capture: true });
      if (intervalId !== undefined) window.clearInterval(intervalId);
    };
  }, []);

  if (!devToolsDetected) return null;

  return (
    <div className="fixed inset-0 z-[99999] bg-[#07080d]/95 backdrop-blur-xl flex items-center justify-center p-4 select-none">
      <div className="max-w-md w-full rounded-2xl border border-destructive/30 bg-card/95 p-6 text-center shadow-2xl space-y-4">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-destructive/15 border border-destructive/30">
          <ShieldAlert className="h-7 w-7 text-destructive" />
        </div>
        <div className="space-y-1.5">
          <h2 className="text-lg font-bold text-foreground">Inspeção bloqueada</h2>
          <p className="text-sm text-muted-foreground leading-relaxed">
            O uso de ferramentas de desenvolvedor (DevTools) não é permitido nesta página.
            Feche o painel de inspeção para continuar navegando.
          </p>
        </div>
        <Button
          onClick={() => window.location.reload()}
          className="w-full gap-2"
        >
          <RefreshCw className="h-4 w-4" />
          Recarregar página
        </Button>
      </div>
    </div>
  );
};
