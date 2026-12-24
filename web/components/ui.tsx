"use client";

import {
  Children,
  createContext,
  isValidElement,
  useContext,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type ReactNode,
} from "react";
import { useServerInsertedHTML } from "next/navigation";
import { LocaleProvider, useLocale } from "../lib/i18n";
import { publicLightTheme as servinexaTheme } from "../lib/public-theme";
import {
  Badge as FluentBadge,
  Button as FluentButton,
  Card as FluentCard,
  Checkbox as FluentCheckbox,
  Dialog,
  DialogSurface,
  Dropdown,
  Option,
  MessageBar as FluentMessageBar,
  MessageBarBody,
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableHeaderCell,
  TableRow,
  Tooltip,
  Toast,
  Toaster,
  ToastTitle,
  ToastTrigger,
  useToastController,
  type ToastIntent,
  FluentProvider,
  Input as FluentInput,
  Label,
  Link,
  RendererProvider,
  Select as FluentSelect,
  Textarea as FluentTextarea,
  createDOMRenderer,
  makeStyles,
  renderToStyleElements,
  useRestoreFocusTarget,
} from "@fluentui/react-components";
import {
  CheckCircle2,
  CircleAlert,
  CircleDashed,
  CircleHelp,
  CircleX,
  Clock3,
  FileUp,
  PauseCircle,
  X as CloseIcon,
} from "lucide-react";

export {
  Dropdown,
  Label,
  Link,
  Option,
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableHeaderCell,
  TableRow,
};
export {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Coins,
  Copy,
  Download,
  ListOrdered,
  LogIn,
  LogOut,
  RefreshCw,
  Scale,
  UserPlus,
  X,
} from "lucide-react";

const TooltipMountContext = createContext<HTMLElement | null | undefined>(
  undefined,
);
const NotificationContext = createContext<string | undefined>(undefined);
const useNotificationStyles = makeStyles({
  toaster: { width: "min(380px, calc(100vw - 32px))" },
});

export function NotificationProvider({ children }: { children: ReactNode }) {
  const { t } = useLocale();
  const id = useId();
  const styles = useNotificationStyles();
  return (
    <NotificationContext.Provider value={id}>
      {children}
      <Toaster
        toasterId={id}
        position="top-end"
        limit={3}
        pauseOnHover
        pauseOnWindowBlur
        offset={{ horizontal: 16, vertical: 16 }}
        aria-label={t("Notifications")}
        className={styles.toaster}
      />
    </NotificationContext.Provider>
  );
}

export function useNotification() {
  const { t } = useLocale();
  const toasterId = useContext(NotificationContext);
  const { dispatchToast, dismissToast, updateToast } =
    useToastController(toasterId);
  const prefix = useId();
  const sequence = useRef(0);
  const current = useRef<{ id: string; message: string } | null>(null);
  const content = useCallback(
    (message: string) => (
      <Toast
        style={{ width: "100%", maxWidth: "100%", overflowWrap: "anywhere" }}
      >
        <ToastTitle
          action={
            <ToastTrigger>
              <FluentButton
                appearance="subtle"
                icon={<CloseIcon size={16} aria-hidden="true" />}
                aria-label={t("Dismiss notification")}
              />
            </ToastTrigger>
          }
        >
          {t(message)}
        </ToastTitle>
      </Toast>
    ),
    [t],
  );
  useEffect(() => {
    if (current.current)
      updateToast({
        toastId: current.current.id,
        content: content(current.current.message),
      });
  }, [content, updateToast]);
  useEffect(
    () => () => {
      if (current.current) dismissToast(current.current.id);
    },
    [dismissToast],
  );
  return useCallback(
    (message: string, intent: ToastIntent = "success") => {
      if (current.current) dismissToast(current.current.id);
      current.current = null;
      if (!message) return;
      const id = `${prefix}-${++sequence.current}`;
      current.current = { id, message };
      dispatchToast(content(message), {
        toastId: id,
        intent,
        timeout: intent === "error" ? 10000 : 6000,
        onStatusChange: (_, data) => {
          if (data.status === "dismissed" && current.current?.id === id)
            current.current = null;
        },
      });
    },
    [content, dismissToast, dispatchToast, prefix],
  );
}

type BadgeProps = ComponentPropsWithoutRef<typeof FluentBadge>;

export function Badge({
  children,
  className,
  appearance = "tint",
  color = "subtle",
  shape = "circular",
  size = "large",
  ...props
}: BadgeProps) {
  const { number } = useLocale();
  return (
    <FluentBadge
      {...props}
      appearance={appearance}
      color={color}
      shape={shape}
      size={size}
      className={`studio-badge ${className || ""}`}
    >
      <span className="studio-badge-label">
        {typeof children === "number" ? number(children) : children}
      </span>
    </FluentBadge>
  );
}

export function StatusBadge({
  status,
  children,
  className,
  ...props
}: Omit<BadgeProps, "color" | "icon"> & { status: string }) {
  const { t } = useLocale();
  const success = [
    "active",
    "published",
    "succeeded",
    "approved",
    "connected",
  ].includes(status);
  const danger = [
    "dead",
    "failed",
    "rejected",
    "suspended",
    "blocked",
    "unpublished",
  ].includes(status);
  const waiting = ["pending", "submitted", "under_review"].includes(status);
  const warning =
    waiting ||
    [
      "paused",
      "needs_information",
      "expired",
      "unverified",
      "unconfigured",
    ].includes(status);
  const color = success
    ? "success"
    : danger
      ? "danger"
      : warning
        ? "warning"
        : status === "draft"
          ? "informative"
          : "subtle";
  const Icon = success
    ? CheckCircle2
    : danger
      ? CircleX
      : status === "paused"
        ? PauseCircle
        : waiting
          ? Clock3
          : warning
            ? CircleAlert
            : status === "draft"
              ? CircleDashed
              : CircleHelp;
  return (
    <Badge
      {...props}
      color={color}
      icon={<Icon aria-hidden="true" focusable="false" />}
      className={`status-badge${children === undefined ? " status-badge--code" : ""} ${className || ""}`}
    >
      {children ?? t(status.replace(/_/g, " "))}
    </Badge>
  );
}

export function Card({
  as: Tag = "section",
  children,
  ...props
}: ComponentPropsWithoutRef<"section"> & {
  as?: "section" | "article" | "aside" | "div";
}) {
  return (
    <Tag {...props}>
      <FluentCard className="fluent-card-content" appearance="subtle">
        {children}
      </FluentCard>
    </Tag>
  );
}

export function UiProvider({
  children,
  portal,
}: {
  children: ReactNode;
  portal?: "customer" | "operator";
}) {
  return (
    <LocaleProvider portal={portal}>
      <FluentUiProvider>{children}</FluentUiProvider>
    </LocaleProvider>
  );
}

function FluentUiProvider({ children }: { children: ReactNode }) {
  const { t: ui } = useLocale();
  const [renderer] = useState(() => createDOMRenderer());
  const tooltipLayer = useRef<HTMLDivElement>(null);
  const [tooltipMount, setTooltipMount] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const update = () =>
      setTooltipMount(
        (document.fullscreenElement as HTMLElement | null) ??
          tooltipLayer.current,
      );
    update();
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, []);
  useServerInsertedHTML(() => {
    const styles = renderToStyleElements(renderer);
    renderer.stylesheets = {};
    return <>{styles}</>;
  });
  return (
    <RendererProvider renderer={renderer}>
      <FluentProvider theme={servinexaTheme} className="fluent-app">
        <NotificationProvider>
          <TooltipMountContext.Provider value={tooltipMount}>
            {children}
          </TooltipMountContext.Provider>
          <div
            ref={tooltipLayer}
            role="region"
            aria-label={ui("Action tooltips")}
          />
        </NotificationProvider>
      </FluentProvider>
    </RendererProvider>
  );
}

export function AccessibilityNavigation() {
  const { t } = useLocale();
  return (
    <nav aria-label={t("Accessibility navigation")}>
      <Link className="skip-link" href="#main-content">
        {t("Skip to main content")}
      </Link>
    </nav>
  );
}

function buttonLabel(children: ReactNode): string {
  return Children.toArray(children)
    .map((child) =>
      typeof child === "string" || typeof child === "number"
        ? String(child)
        : isValidElement<{
              children?: ReactNode;
              "aria-hidden"?: boolean | "true" | "false";
            }>(child) &&
            child.props["aria-hidden"] !== true &&
            child.props["aria-hidden"] !== "true"
          ? buttonLabel(child.props.children)
          : "",
    )
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

function buttonIcon(children: ReactNode): ReactNode {
  for (const child of Children.toArray(children)) {
    if (!isValidElement<{ children?: ReactNode }>(child)) continue;
    if (
      child.type === "svg" ||
      (typeof child.type !== "string" && child.props.children === undefined)
    )
      return child;
    const icon = buttonIcon(child.props.children);
    if (icon) return icon;
  }
  return null;
}

type ButtonProps = ComponentPropsWithoutRef<"button"> & {
  icon?: ReactNode;
  iconOnly?: boolean;
};

export function Button({
  type = "submit",
  className,
  children,
  icon,
  iconOnly,
  title,
  "aria-label": accessibleLabel,
  ...props
}: ButtonProps) {
  const tooltipId = useId();
  const tooltipMount = useContext(TooltipMountContext);
  const classes = className?.split(/\s+/) || [];
  const appearance = classes.includes("primary")
    ? "primary"
    : classes.includes("icon-button")
      ? "subtle"
      : "secondary";
  const compact =
    iconOnly ??
    classes.some((name) =>
      [
        "icon-button",
        "phone-dial-key",
        "phone-send",
        "phone-backspace",
      ].includes(name),
    );
  const label = accessibleLabel || buttonLabel(children) || title || "";
  const tooltip = title && title !== label ? `${label}. ${title}` : label;
  const actionIcon = buttonIcon(children) || icon;
  const button = (
    <FluentButton
      type={type}
      className={`${className || ""} action-button${compact ? " action-button--icon" : ""}`}
      appearance={appearance}
      aria-label={label}
      {...props}
      aria-describedby={[props["aria-describedby"], tooltipId]
        .filter(Boolean)
        .join(" ")}
    >
      {actionIcon && (
        <span className="action-button-icon" aria-hidden="true">
          {actionIcon}
        </span>
      )}
      {!compact && (
        <span className="action-button-label">{buttonLabel(children)}</span>
      )}
    </FluentButton>
  );
  const target =
    props.role === "tab" ? (
      button
    ) : (
      <span className="action-tooltip-target">{button}</span>
    );
  if (tooltipMount === null) return target;
  return (
    <Tooltip
      content={{
        id: tooltipId,
        children: <span lang={props.lang}>{tooltip}</span>,
      }}
      relationship="description"
      mountNode={tooltipMount}
    >
      {target}
    </Tooltip>
  );
}

export function DialogButton(props: ButtonProps) {
  const restoreFocus = useRestoreFocusTarget();
  return <Button {...restoreFocus} {...props} />;
}

type InputProps = Omit<
  ComponentPropsWithoutRef<"input">,
  "size" | "value" | "defaultValue" | "type" | "children"
> & {
  type?: ComponentPropsWithoutRef<typeof FluentInput>["type"] | "checkbox";
  value?: string | number;
  defaultValue?: string | number;
};
export function Input({ value, defaultValue, type, ...props }: InputProps) {
  if (type === "checkbox") {
    const { checked, defaultChecked, onChange, ...rest } = props;
    return (
      <FluentCheckbox
        {...rest}
        checked={checked}
        defaultChecked={defaultChecked}
        onChange={onChange}
      />
    );
  }
  return (
    <FluentInput
      {...props}
      type={type}
      value={value === undefined ? undefined : String(value)}
      defaultValue={
        defaultValue === undefined ? undefined : String(defaultValue)
      }
    />
  );
}

export function FileUpload({
  label,
  id: suppliedId,
  onChange,
  ...props
}: Omit<ComponentPropsWithoutRef<"input">, "type" | "children"> & {
  label: string;
}) {
  const { t: ui } = useLocale();
  const generatedId = useId(),
    id = suppliedId || generatedId;
  const ref = useRef<HTMLInputElement>(null);
  const [filename, setFilename] = useState("");
  return (
    <div className="file-upload">
      <Label htmlFor={id}>{label}</Label>
      <input
        {...props}
        id={id}
        ref={ref}
        type="file"
        className="file-control"
        tabIndex={-1}
        onChange={(event) => {
          setFilename(event.target.files?.[0]?.name || "");
          onChange?.(event);
        }}
      />
      <Button
        type="button"
        icon={<FileUp />}
        disabled={props.disabled}
        onClick={() => ref.current?.click()}
      >
        {ui("Choose document")}
      </Button>
      <span className="muted small" aria-live="polite">
        {filename || ui("No document chosen")}
      </span>
    </div>
  );
}
export function Select({
  value,
  defaultValue,
  ...props
}: Omit<ComponentPropsWithoutRef<"select">, "size" | "multiple">) {
  return (
    <FluentSelect
      {...props}
      value={value === undefined ? undefined : String(value)}
      defaultValue={
        defaultValue === undefined ? undefined : String(defaultValue)
      }
    />
  );
}

export function Textarea({
  value,
  defaultValue,
  ...props
}: ComponentPropsWithoutRef<"textarea">) {
  return (
    <FluentTextarea
      {...props}
      value={value === undefined ? undefined : String(value)}
      defaultValue={
        defaultValue === undefined ? undefined : String(defaultValue)
      }
    />
  );
}

/** Record total for a card heading; hidden until the total is known. */
export function RecordCount({ count }: { count: number | undefined }) {
  const { t } = useLocale();
  if (count === undefined) return null;
  return (
    <Badge className="pill">
      {`${count} ${t(count === 1 ? "record" : "records")}`}
    </Badge>
  );
}

export function MessageBar({
  className,
  children,
  intent: requestedIntent,
  ...props
}: ComponentPropsWithoutRef<"div"> & {
  intent?: "info" | "success" | "warning" | "error";
}) {
  // Never default to success: an unmarked message is usually a notice or a
  // failure, and a green check on "unavailable" reads as a broken product.
  const intent =
    requestedIntent ??
    (className?.includes("error") || props.role === "alert"
      ? "error"
      : className?.includes("warning")
        ? "warning"
        : className?.includes("success")
          ? "success"
          : "info");
  return (
    <FluentMessageBar
      {...props}
      className={className}
      intent={intent}
      layout="multiline"
    >
      <MessageBarBody>{children}</MessageBarBody>
    </FluentMessageBar>
  );
}

export function Modal({
  busy,
  dismissOnOutside = false,
  frame = true,
  onClose,
  children,
  className,
  ...props
}: ComponentPropsWithoutRef<"div"> & {
  busy: boolean;
  dismissOnOutside?: boolean;
  /**
   * Use the console dialog frame (header, body, grey footer). Turn it off
   * for surfaces with their own layout, such as drawers and the simulator.
   */
  frame?: boolean;
  onClose: () => void;
}) {
  const [opener] = useState(() =>
    typeof document === "undefined" ? null : document.activeElement,
  );
  const surface = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!dismissOnOutside || busy) return;
    const dismiss = (event: MouseEvent) => {
      if (
        surface.current &&
        event.target instanceof Node &&
        !surface.current.contains(event.target)
      )
        onClose();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    document.addEventListener("click", dismiss, true);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("click", dismiss, true);
      document.removeEventListener("keydown", escape, true);
    };
  }, [busy, dismissOnOutside, onClose]);
  useEffect(() => {
    surface.current
      ?.querySelector<HTMLElement>(
        "button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href]",
      )
      ?.focus();
    return () => {
      queueMicrotask(() => {
        if (surface.current?.isConnected) return;
        if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
        else document.getElementById("page-title")?.focus();
      });
    };
  }, [opener]);
  return (
    <Dialog
      open
      surfaceMotion={{ duration: 0, exitDuration: 0 }}
      onOpenChange={(_, data) => {
        if (!data.open && !busy) onClose();
      }}
    >
      <DialogSurface
        {...props}
        className={
          [frame ? "console-dialog" : "", className]
            .filter(Boolean)
            .join(" ") || undefined
        }
        ref={surface}
        mountNode={
          typeof document === "undefined"
            ? undefined
            : ((document.fullscreenElement as HTMLElement | null) ?? undefined)
        }
        backdropMotion={{ duration: 0, exitDuration: 0 }}
        aria-busy={busy}
      >
        {children}
      </DialogSurface>
    </Dialog>
  );
}
