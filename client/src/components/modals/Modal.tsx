import {
  createContext,
  isValidElement,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from "react";

interface ModalPresenceContextValue {
  isClosing: boolean;
  backdropRef?: RefObject<HTMLDivElement | null>;
}

const ModalPresenceContext = createContext<ModalPresenceContextValue>({
  isClosing: false,
});

export function ModalPresence({ children }: { children: ReactNode }) {
  const validChild = isValidElement(children) ? children : null;
  const [closingChild, setClosingChild] = useState<ReactElement | null>(null);
  const lastChildRef = useRef<ReactElement | null>(null);
  const backdropRef = useRef<HTMLDivElement>(null);

  if (validChild && closingChild) {
    setClosingChild(null);
  } else if (!validChild && lastChildRef.current && !closingChild) {
    setClosingChild(lastChildRef.current);
  }

  useLayoutEffect(() => {
    if (validChild) {
      lastChildRef.current = validChild;
    }
  }, [validChild]);

  useEffect(() => {
    if (!closingChild) {
      return;
    }
    lastChildRef.current = null;
    let cancelled = false;
    const animations = backdropRef.current?.getAnimations({ subtree: true }) ?? [];
    if (animations.length === 0) {
      setClosingChild(null);
      return;
    }
    void Promise.race([
      Promise.allSettled(animations.map((animation) => animation.finished)),
      new Promise<void>((resolve) => window.setTimeout(resolve, 400)),
    ]).then(() => {
      if (!cancelled) {
        setClosingChild(null);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [closingChild]);

  const activeChild = validChild ?? closingChild;
  if (!activeChild) {
    return null;
  }

  const isClosing = !validChild && Boolean(closingChild);

  return (
    <ModalPresenceContext.Provider value={{ isClosing, backdropRef }}>
      {activeChild}
    </ModalPresenceContext.Provider>
  );
}

export function Modal({
  title,
  children,
  onClose,
  wide = false,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
}) {
  const { isClosing, backdropRef } = useContext(ModalPresenceContext);

  return (
    <div
      ref={backdropRef}
      className="modal-backdrop"
      data-closing={isClosing ? "" : undefined}
      {...(isClosing ? { inert: "" as unknown as boolean } : {})}
      onMouseDown={(event) => {
        if (!isClosing && event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        className={wide ? "modal modal-wide" : "modal"}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="modal-title">
          <h2>{title}</h2>
        </div>
        {children}
      </div>
    </div>
  );
}
