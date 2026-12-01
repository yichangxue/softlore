"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useLanguage } from "@/app/i18n";
import { Toast } from "@/components/Toast";

interface LoginModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function LoginModal({ isOpen, onClose }: LoginModalProps) {
  const { t, serifFontClass } = useLanguage();
  const [guestName, setGuestName] = useState("");
  const [isLoading, setIsLoading] = useState(false);

  // Add ErrorToast state
  const [errorToast, setErrorToast] = useState({
    isVisible: false,
    message: "",
  });

  const showErrorToast = useCallback((message: string) => {
    setErrorToast({
      isVisible: true,
      message,
    });
  }, []);

  const hideErrorToast = useCallback(() => {
    setErrorToast({
      isVisible: false,
      message: "",
    });
  }, []);

  const modalRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (modalRef.current && !modalRef.current.contains(event.target as Node)) {
        onClose();
      }
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };

    if (isOpen) {
      document.addEventListener("mousedown", handleClickOutside);
      document.addEventListener("keydown", handleEscape);
    }
    
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [isOpen, onClose]);

  const resetForm = () => {
    setGuestName("");
    setErrorToast({ isVisible: false, message: "" } ); // Clear error toast
  };

  const renderInput = (
    type: "text",
    value: string,
    onChange: (value: string) => void,
    placeholder: string,
  ) => {
    return (
      <div className="relative w-full">
        <input
          type={type}
          className={`sl-input text-center text-base ${serifFontClass}`}
          placeholder={placeholder}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          disabled={isLoading}
          autoComplete="off"
        />
      </div>
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    // Guest login mode - only requires a name
    if (!guestName.trim()) {
      showErrorToast(t("auth.nameRequired"));
      return;
    }

    setIsLoading(true);
    setErrorToast({ isVisible: false, message: "" }); // Clear error toast

    try {
      // Store guest data in localStorage
      localStorage.setItem("username", guestName.trim());
      localStorage.setItem("userId", `guest_${Date.now()}`);
      localStorage.setItem("email", "");
      localStorage.setItem("isLoggedIn", "true");
      localStorage.setItem("loginMode", "guest");

      onClose();
      resetForm();
      window.location.reload();
    } catch (err) {
      console.error("Guest login error:", err);
      showErrorToast(t("auth.loginFailed"));
    } finally {
      setIsLoading(false);
    }
  };

  const getTitle = () => {
    return t("auth.guestLogin");
  };

  const getSubmitButtonText = () => {
    return isLoading ? t("auth.entering") : t("auth.enterAsGuest");
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center">
          <motion.div 
            key="login-modal-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 sl-scrim"
            onClick={onClose}
          />
          <motion.div
            key="login-modal-content"
            ref={modalRef}
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.9 }}
            transition={{ type: "spring", damping: 20, stiffness: 300 }}
            className="sl-modal p-5 sm:p-8 w-full max-w-sm sm:max-w-md relative z-10 mx-4"
          >
            <button 
              onClick={onClose}
              aria-label={t("common.cancel")}
              className="absolute top-3 right-3 sm:top-4 sm:right-4 rounded-full p-1 text-[var(--text-soft)] hover:text-[var(--accent-strong)] hover:bg-[var(--surface-hover)] transition-colors"
            >
              <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" className="sm:w-5 sm:h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="18" y1="6" x2="6" y2="18"></line>
                <line x1="6" y1="6" x2="18" y2="18"></line>
              </svg>
            </button>
            
            <div className="text-center mb-6">
              <h1 className={`sl-grad-text text-2xl sm:text-3xl font-bold mb-2 ${serifFontClass}`}>
                {getTitle()}
              </h1>
              <div
                className="mx-auto h-1 w-16 rounded-full"
                style={{ backgroundImage: "var(--grad-accent)" }}
              />
            </div>

            {/* Error Toast */}
            <Toast
              isVisible={errorToast.isVisible}
              message={errorToast.message}
              onClose={hideErrorToast}
              type="error"
            />

            <form onSubmit={handleSubmit} className="w-full space-y-4">
              <>
                {/* Guest: Name Input */}
                <div>
                  {renderInput(
                    "text",
                    guestName,
                    setGuestName,
                    t("auth.guestNamePlaceholder"),
                  )}
                </div>
              </>

              {/* Submit Button */}
              <div className="text-center mt-7">
                <button
                  type="submit"
                  disabled={isLoading}
                  className={`sl-btn sl-btn-accent w-full px-6 py-2.5 text-sm disabled:opacity-50 disabled:cursor-not-allowed ${serifFontClass}`}
                >
                  <span className="relative z-10 flex items-center justify-center gap-2">
                    {isLoading ? (
                      <>
                        <div className="animate-spin w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full"></div>
                        <span className="tracking-wide">{getSubmitButtonText()}</span>
                      </>
                    ) : (
                      <>
                        <span className="tracking-wide">{getSubmitButtonText()}</span>
                        {/* Elegant arrow icon */}
                        <svg 
                          className="w-3.5 h-3.5" 
                          fill="none" 
                          stroke="currentColor" 
                          viewBox="0 0 24 24"
                        >
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M13 7l5 5m0 0l-5 5m5-5H6" />
                        </svg>
                      </>
                    )}
                  </span>
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}
    </AnimatePresence>

  );
}
