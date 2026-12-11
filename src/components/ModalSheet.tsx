import { ReactNode, useEffect, useId } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

export interface ModalSheetProps {
  isOpen: boolean;
  onClose: () => void;
  id?: string;
  title: string;
  subtitle?: string;
  icon?: ReactNode;
  headerEmblem?: ReactNode;
  headerActions?: ReactNode;
  subHeader?: ReactNode;
  footer?: ReactNode;
  maxWidth?: 'lg' | 'xl' | '2xl' | '3xl';
  closeLabel?: string;
  onEscapeOverride?: () => boolean;
  bodyClassName?: string;
  children: ReactNode;
}

const MAX_WIDTH_CLASS: Record<NonNullable<ModalSheetProps['maxWidth']>, string> = {
  lg: 'max-w-lg',
  xl: 'max-w-xl',
  '2xl': 'max-w-2xl',
  '3xl': 'max-w-3xl',
};

export function ModalSheet({
  isOpen,
  onClose,
  id,
  title,
  subtitle,
  icon,
  headerEmblem,
  headerActions,
  subHeader,
  footer,
  maxWidth = '2xl',
  closeLabel = 'Close modal',
  onEscapeOverride,
  bodyClassName = 'p-5 sm:p-6',
  children,
}: ModalSheetProps) {
  const titleId = useId();

  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (onEscapeOverride && onEscapeOverride()) return;
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, onClose, onEscapeOverride]);

  const modalTree = (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          id={id}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={onClose}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-black/80 backdrop-blur-md"
        >
          <motion.div
            initial={{ opacity: 0, y: 28, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.985 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className={`relative w-full ${MAX_WIDTH_CLASS[maxWidth]} max-h-[92dvh] sm:max-h-[86dvh] wk-sheet rounded-t-[32px] sm:rounded-[28px] shadow-2xl flex flex-col overflow-hidden`}
          >
            {/* Mobile Drag Handle */}
            <div className="sm:hidden pt-3 pb-1 flex justify-center shrink-0">
              <div className="w-10 h-1 rounded-full bg-rose-300/35" />
            </div>

            {/* Unified Sticky Header */}
            <div className="flex items-center justify-between px-5 sm:px-6 py-4 border-b border-rose-300/15 gap-3 shrink-0 bg-[#0D0510]/65 backdrop-blur-md">
              <div className="flex items-center gap-3 min-w-0">
                {headerEmblem ? (
                  <div className="shrink-0">{headerEmblem}</div>
                ) : icon ? (
                  <div className="w-9 h-9 rounded-full bg-rose-500/12 border border-rose-300/25 flex items-center justify-center shrink-0">
                    {icon}
                  </div>
                ) : null}
                <div className="min-w-0">
                  <h2
                    id={titleId}
                    className="font-display font-semibold text-base text-white truncate leading-snug"
                  >
                    {title}
                  </h2>
                  {subtitle && (
                    <p className="text-xs text-rose-100/65 truncate mt-0.5">{subtitle}</p>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {headerActions}
                <button
                  type="button"
                  onClick={onClose}
                  aria-label={closeLabel}
                  className="w-10 h-10 sm:w-9 sm:h-9 rounded-full flex items-center justify-center text-rose-100/65 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Optional Sub-Header (Tabs / Filter / Summary Strip) */}
            {subHeader && <div className="shrink-0">{subHeader}</div>}

            {/* Scrollable Body */}
            <div
              className={`flex-1 overflow-y-auto overscroll-contain ${
                footer ? '' : 'pb-safe'
              } ${bodyClassName}`}
            >
              {children}
            </div>

            {/* Optional Sticky Footer */}
            {footer && (
              <div className="shrink-0 border-t border-rose-300/15 bg-[#0A040D]/80 backdrop-blur-md">
                {footer}
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );

  if (typeof document !== 'undefined') {
    return createPortal(modalTree, document.body);
  }
  return modalTree;
}
