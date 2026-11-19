import React, { useState, useRef, useEffect } from 'react';
import {
  Search,
  ClipboardList,
  Camera,
  Headphones,
  MessageCircle,
  Building2,
  X,
  ExternalLink,
} from 'lucide-react';
import { FixitRoute } from '../hooks/useFixitRouter';
import { generateDirectWhatsAppLink, openWhatsAppSafely } from '../lib/whatsapp';

interface BottomNavProps {
  currentRoute: FixitRoute;
  navigate: (route: FixitRoute) => void;
}

export const BottomNav: React.FC<BottomNavProps> = ({ currentRoute, navigate }) => {
  const [isSupportOpen, setIsSupportOpen] = useState(false);
  const supportMenuRef = useRef<HTMLDivElement>(null);

  // Cerrar el menú de apoyo al hacer clic fuera o al cambiar de ruta
  useEffect(() => {
    setIsSupportOpen(false);
  }, [currentRoute]);

  useEffect(() => {
    if (!isSupportOpen) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (supportMenuRef.current && !supportMenuRef.current.contains(event.target as Node)) {
        setIsSupportOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [isSupportOpen]);

  const isSearchActive =
    currentRoute.step === 'home' ||
    currentRoute.step === 'category' ||
    currentRoute.step === 'service' ||
    currentRoute.step === 'detail' ||
    currentRoute.step === 'summary' ||
    currentRoute.step === 'pintura';
  const isWorkActive = currentRoute.step === 'admin';
  const isClosureActive = currentRoute.step === 'closure';
  const isSupportActive = isSupportOpen || currentRoute.step === 'pro';

  const handleOpenCentralWhatsApp = () => {
    const url = generateDirectWhatsAppLink(
      'Hola central FIXIT, necesito apoyo operativo desde la aplicación FIXIT.'
    );
    openWhatsAppSafely(url);
    setIsSupportOpen(false);
  };

  const handleOpenPro = () => {
    setIsSupportOpen(false);
    navigate({ step: 'pro' });
  };

  return (
    <div ref={supportMenuRef} className="fixed bottom-0 inset-x-0 z-40 no-print q-no-print">
      {/* Menú rápido de Apoyo (WhatsApp Central + FIXIT Pro) */}
      {isSupportOpen && (
        <div className="max-w-xl mx-auto px-3 pb-2">
          <div className="bg-[#FFFEFA] border border-[#DED4C5] rounded-2xl shadow-2xl overflow-hidden animate-in fade-in slide-in-from-bottom-2 duration-150">
            <div className="flex items-center justify-between px-4 py-2.5 bg-[#082D60] text-white">
              <div className="flex items-center gap-2">
                <Headphones className="w-4 h-4 text-[#0B72D9]" />
                <span className="text-xs font-bold tracking-wide uppercase">
                  Centro de Apoyo FIXIT
                </span>
              </div>
              <button
                type="button"
                onClick={() => setIsSupportOpen(false)}
                aria-label="Cerrar menú de apoyo"
                className="p-1 rounded-lg hover:bg-white/15 text-white/80 hover:text-white transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-2.5 space-y-2 bg-[#F6F4EF]">
              <button
                type="button"
                onClick={handleOpenCentralWhatsApp}
                id="btn-bottomnav-whatsapp"
                className="w-full flex items-center justify-between gap-3 px-3.5 py-3 rounded-xl bg-[#FFFEFA] hover:bg-[#25D366]/10 border border-[#DED4C5] hover:border-[#25D366]/50 transition-all text-left cursor-pointer active:scale-[0.99]"
              >
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-[#25D366]/15 text-[#128C7E] flex items-center justify-center shrink-0">
                    <MessageCircle className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="text-xs font-bold text-[#082D60]">
                      WhatsApp Central FIXIT
                    </div>
                    <div className="text-[11px] text-[#756A5D]">
                      Soporte directo al +507 6535-6072
                    </div>
                  </div>
                </div>
                <ExternalLink className="w-4 h-4 text-[#756A5D] shrink-0" />
              </button>

              <button
                type="button"
                onClick={handleOpenPro}
                id="btn-bottomnav-pro"
                className="w-full flex items-center justify-between gap-3 px-3.5 py-3 rounded-xl bg-[#FFFEFA] hover:bg-[#0B72D9]/10 border border-[#DED4C5] hover:border-[#0B72D9]/40 transition-all text-left cursor-pointer active:scale-[0.99]"
              >
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-[#0B72D9]/12 text-[#0B72D9] flex items-center justify-center shrink-0">
                    <Building2 className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="text-xs font-bold text-[#082D60] flex items-center gap-1.5">
                      <span>FIXIT PRO</span>
                      <span className="text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded bg-[#0B72D9]/15 text-[#0B72D9]">
                        Empresas
                      </span>
                    </div>
                    <div className="text-[11px] text-[#756A5D]">
                      Planes de mantenimiento comercial y B2B
                    </div>
                  </div>
                </div>
                <span className="text-xs font-bold text-[#0B72D9]">Abrir</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Barra inferior fija estilo app nativa (Copeland) con paleta FIXIT */}
      <nav
        aria-label="Navegación principal inferior"
        className="bg-[#082D60] text-white border-t border-[#0B72D9]/30 shadow-[0_-4px_20px_rgba(8,45,96,0.22)] pb-[env(safe-area-inset-bottom)]"
      >
        <div className="max-w-3xl mx-auto grid grid-cols-4">
          <button
            type="button"
            id="btn-bottomnav-search"
            onClick={() => navigate({ step: 'home' })}
            className={`relative flex flex-col items-center justify-center gap-1 py-2.5 px-1 transition-colors cursor-pointer active:scale-95 ${
              isSearchActive
                ? 'bg-[#0B72D9] text-white font-bold'
                : 'text-white/80 hover:text-white hover:bg-white/10 font-medium'
            }`}
          >
            {isSearchActive && (
              <span className="absolute top-0 inset-x-3 h-0.5 bg-[#F6F4EF] rounded-b-full" />
            )}
            <Search className="w-5 h-5" />
            <span className="text-[11px] leading-none">Buscar</span>
          </button>

          <button
            type="button"
            id="btn-bottomnav-work"
            onClick={() => navigate({ step: 'admin' })}
            className={`relative flex flex-col items-center justify-center gap-1 py-2.5 px-1 transition-colors cursor-pointer active:scale-95 ${
              isWorkActive
                ? 'bg-[#0B72D9] text-white font-bold'
                : 'text-white/80 hover:text-white hover:bg-white/10 font-medium'
            }`}
          >
            {isWorkActive && (
              <span className="absolute top-0 inset-x-3 h-0.5 bg-[#F6F4EF] rounded-b-full" />
            )}
            <ClipboardList className="w-5 h-5" />
            <span className="text-[11px] leading-none">Trabajo</span>
          </button>

          <button
            type="button"
            id="btn-bottomnav-closure"
            onClick={() => navigate({ step: 'closure' })}
            className={`relative flex flex-col items-center justify-center gap-1 py-2.5 px-1 transition-colors cursor-pointer active:scale-95 ${
              isClosureActive
                ? 'bg-[#0B72D9] text-white font-bold'
                : 'text-white/80 hover:text-white hover:bg-white/10 font-medium'
            }`}
          >
            {isClosureActive && (
              <span className="absolute top-0 inset-x-3 h-0.5 bg-[#F6F4EF] rounded-b-full" />
            )}
            <Camera className="w-5 h-5" />
            <span className="text-[11px] leading-none">Cierre</span>
          </button>

          <button
            type="button"
            id="btn-bottomnav-support"
            aria-expanded={isSupportOpen}
            onClick={() => setIsSupportOpen((prev) => !prev)}
            className={`relative flex flex-col items-center justify-center gap-1 py-2.5 px-1 transition-colors cursor-pointer active:scale-95 ${
              isSupportActive
                ? 'bg-[#0B72D9] text-white font-bold'
                : 'text-white/80 hover:text-white hover:bg-white/10 font-medium'
            }`}
          >
            {isSupportActive && (
              <span className="absolute top-0 inset-x-3 h-0.5 bg-[#F6F4EF] rounded-b-full" />
            )}
            <Headphones className="w-5 h-5" />
            <span className="text-[11px] leading-none">Apoyo</span>
          </button>
        </div>
      </nav>
    </div>
  );
};
