import React, { useState, useEffect } from "react";
import { simulateUPI } from "../services/paymentService";

const formatVnd = (amount) => `${Number(amount || 0).toLocaleString("vi-VN")} VNĐ`;

// ── Icons ─────────────────────────────────────────────────────────────────────
const WalletIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="w-5 h-5">
    <rect x="2" y="7" width="20" height="14" rx="2" />
    <path strokeLinecap="round" d="M16 2H6a2 2 0 00-2 2v3" />
    <circle cx="17" cy="14" r="1.5" fill="currentColor" stroke="none" />
  </svg>
);

const CloseIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="w-4 h-4">
    <line x1="18" y1="6" x2="6" y2="18" strokeLinecap="round" />
    <line x1="6" y1="6" x2="18" y2="18" strokeLinecap="round" />
  </svg>
);

// ── QR / Transfer Simulation Overlay ──────────────────────────────────────────
const TransferOverlay = ({ mode = "deposit", amount, destination, onSuccess, onFail }) => {
  const [stage, setStage] = useState(mode === "deposit" ? "qr" : "processing"); // qr | processing | success | failed

  useEffect(() => {
    const t1 = mode === "deposit" ? setTimeout(() => setStage("processing"), 800) : null;
    const t2 = setTimeout(() => {
      simulateUPI(amount)
        .then(() => { setStage("success"); setTimeout(onSuccess, 900); })
        .catch(() => { setStage("failed"); setTimeout(onFail, 1200); });
    }, mode === "deposit" ? 1600 : 1100);
    return () => {
      if (t1) clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [mode, amount, onSuccess, onFail]);

  return (
    <div className="absolute inset-0 z-20 bg-[#0d0d0d]/95 backdrop-blur-sm flex flex-col items-center justify-center gap-4 rounded-2xl p-4">
      {stage === "qr" && (
        <>
          <div className="w-24 h-24 bg-white rounded-xl p-2 flex items-center justify-center">
            <svg viewBox="0 0 100 100" className="w-full h-full">
              {[0,1,2,3,4,5,6].map((r) => [0,1,2,3,4,5,6].map((c) => {
                const corner = (r < 2 && c < 2) || (r < 2 && c > 4) || (r > 4 && c < 2);
                const fill = corner || (r + c) % 2 === 0 ? "#000" : "transparent";
                return <rect key={`${r}${c}`} x={c*14+1} y={r*14+1} width="12" height="12" fill={fill} rx="1" />;
              }))}
            </svg>
          </div>
          <div className="text-center">
            <p className="text-xs text-gray-400">Quét mã VietQR để nạp tiền</p>
            <p className="text-xl font-black text-[#c6ff00] mt-1">{formatVnd(amount)}</p>
          </div>
        </>
      )}
      {stage === "processing" && (
        <>
          <svg className="animate-spin h-10 w-10 text-[#c6ff00]" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-20" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" />
            <path className="opacity-80" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
          </svg>
          <p className="text-sm text-gray-300 font-medium">
            {mode === "withdraw" ? `Đang chuyển tiền về ${destination}…` : "Đang xử lý giao dịch…"}
          </p>
        </>
      )}
      {stage === "success" && (
        <div className="flex flex-col items-center gap-2.5 animate-[bounce-in_0.4s_ease_forwards] text-center">
          <div className="w-14 h-14 rounded-full bg-[#c6ff00]/15 border border-[#c6ff00]/30 flex items-center justify-center">
            <svg viewBox="0 0 24 24" fill="none" stroke="#c6ff00" strokeWidth="2.5" className="w-8 h-8">
              <polyline points="20 6 9 17 4 12" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </div>
          <p className="text-sm font-bold text-[#c6ff00]">
            {mode === "withdraw" ? "Rút tiền thành công!" : "Nạp tiền thành công!"}
          </p>
          <p className="text-xs text-gray-300">
            {mode === "withdraw"
              ? `Đã chuyển ${formatVnd(amount)} về ${destination}`
              : `Đã cộng ${formatVnd(amount)} vào ví`}
          </p>
        </div>
      )}
      {stage === "failed" && (
        <div className="flex flex-col items-center gap-2.5 text-center">
          <div className="w-14 h-14 rounded-full bg-red-500/10 border border-red-500/30 flex items-center justify-center">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="w-8 h-8 text-red-400">
              <line x1="18" y1="6" x2="6" y2="18" strokeLinecap="round" />
              <line x1="6" y1="6" x2="18" y2="18" strokeLinecap="round" />
            </svg>
          </div>
          <p className="text-sm font-bold text-red-400">Giao dịch thất bại</p>
          <p className="text-xs text-gray-400">Vui lòng thử lại sau</p>
        </div>
      )}
    </div>
  );
};

// ── Transaction Row ───────────────────────────────────────────────────────────
const TxRow = ({ tx }) => {
  const isCredit = tx.type === "credit";
  const isRefund = tx.type === "refund";

  const color  = isCredit ? "text-emerald-400" : isRefund ? "text-blue-400" : "text-red-400";
  const bg     = isCredit ? "bg-emerald-500/10 border-emerald-500/20" : isRefund ? "bg-blue-500/10 border-blue-500/20" : "bg-red-500/10 border-red-500/20";
  const prefix = isCredit ? "+" : isRefund ? "↩ " : "−";
  const icon   = isCredit ? "↑" : isRefund ? "↩" : "↓";

  const dateStr = new Date(tx.created_at).toLocaleString("vi-VN", {
    day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit",
  });

  return (
    <div className="flex items-center gap-3 py-2.5 border-b border-white/[0.06] last:border-0">
      <div className={`w-8 h-8 rounded-lg ${bg} border flex items-center justify-center flex-shrink-0`}>
        <span className={`text-xs font-black ${color}`}>{icon}</span>
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-xs font-semibold text-white truncate">{tx.description}</p>
        <p className="text-[10px] text-gray-400 mt-0.5">{dateStr}</p>
      </div>
      <span className={`text-xs font-extrabold ${color} flex-shrink-0`}>
        {prefix}{formatVnd(tx.amount)}
      </span>
    </div>
  );
};

// ── Preset Amount Button ───────────────────────────────────────────────────────
const PresetBtn = ({ amount, selected, accent = "#c6ff00", onClick }) => (
  <button
    type="button"
    onClick={() => onClick(amount)}
    className={`py-2 rounded-xl text-xs font-bold border transition-all duration-200 ${
      selected
        ? "text-[#0f0f0f] shadow-[0_0_12px_rgba(198,255,0,0.28)]"
        : "bg-white/5 text-gray-300 border-white/10 hover:border-white/30 hover:text-white"
    }`}
    style={selected ? { backgroundColor: accent, borderColor: accent } : undefined}
  >
    {(amount / 1000).toLocaleString("vi-VN")}k
  </button>
);

// ── Main WalletPanel ──────────────────────────────────────────────────────────
const DEPOSIT_PRESETS = [10000, 20000, 50000, 100000];
const WITHDRAW_PRESETS = [5000, 10000, 50000, 100000];
const WITHDRAW_METHODS = ["Vietcombank", "MB Bank", "MoMo", "ZaloPay"];

const WalletPanel = ({
  isOpen,
  onClose,
  walletBalance = 0,
  transactions = [],
  addMoney,
  withdrawMoney,
}) => {
  const [visible, setVisible]       = useState(false);
  const [activeTab, setActiveTab]   = useState("deposit"); // "deposit" | "withdraw"
  const [selectedPreset, setPreset] = useState(null);
  const [customAmt, setCustomAmt]   = useState("");
  const [withdrawDest, setWithdrawDest] = useState(WITHDRAW_METHODS[0]);
  const [overlayMode, setOverlayMode]   = useState(null); // null | "deposit" | "withdraw"
  const [isProcessing, setIsProcessing] = useState(false);
  const [actionError, setActionError]   = useState("");

  useEffect(() => {
    if (isOpen) {
      const t = setTimeout(() => setVisible(true), 10);
      return () => clearTimeout(t);
    } else {
      setVisible(false);
    }
  }, [isOpen]);

  if (!isOpen && !visible) return null;

  const activeAmount =
    customAmt && Number(customAmt) > 0
      ? Number(customAmt)
      : selectedPreset;

  const isWithdrawTab = activeTab === "withdraw";
  const insufficientBalance = isWithdrawTab && activeAmount > walletBalance;

  const switchTab = (tab) => {
    setActiveTab(tab);
    setPreset(null);
    setCustomAmt("");
    setActionError("");
  };

  const handleSubmit = () => {
    setActionError("");
    if (!activeAmount || activeAmount <= 0) {
      setActionError("Vui lòng chọn hoặc nhập số tiền hợp lệ.");
      return;
    }
    if (isWithdrawTab && activeAmount > walletBalance) {
      setActionError("Số dư trong ví không đủ để thực hiện rút tiền.");
      return;
    }
    setOverlayMode(activeTab);
  };

  const handleOverlaySuccess = async () => {
    const mode = overlayMode;
    setOverlayMode(null);
    setIsProcessing(true);
    setActionError("");
    try {
      if (mode === "withdraw" && withdrawMoney) {
        await withdrawMoney(activeAmount, withdrawDest);
      } else if (mode === "deposit" && addMoney) {
        await addMoney(activeAmount);
      }
      setPreset(null);
      setCustomAmt("");
    } catch (e) {
      setActionError(e?.message || "Không thể hoàn tất giao dịch.");
    } finally {
      setIsProcessing(false);
    }
  };

  const handleOverlayFail = () => {
    setOverlayMode(null);
    setActionError("Giao dịch thất bại, vui lòng thử lại.");
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end font-['Inter']">
      {/* Backdrop */}
      <div
        className="absolute inset-0 cursor-pointer transition-all duration-300"
        style={{
          background: visible ? "rgba(0,0,0,0.55)" : "rgba(0,0,0,0)",
          backdropFilter: visible ? "blur(4px)" : "blur(0px)",
        }}
        onClick={onClose}
      />

      {/* Panel */}
      <div
        className="relative w-full max-w-md h-full bg-[#0d0d0d] border-l border-white/10 shadow-2xl flex flex-col transition-transform ease-out"
        style={{ transform: visible ? "translateX(0)" : "translateX(100%)", transitionDuration: "350ms" }}
      >
        {/* Header */}
        <div className="p-6 border-b border-white/10 flex items-center justify-between bg-[#111] relative overflow-hidden">
          <div className="absolute inset-0 bg-gradient-to-r from-transparent via-[#c6ff00]/3 to-transparent pointer-events-none" />
          <div className="relative z-10">
            <h2 className="text-lg font-black text-white tracking-wide flex items-center gap-2">
              <WalletIcon /> Ví của tôi
            </h2>
            <p className="text-xs text-gray-300 mt-0.5">Nạp tiền · Rút tiền · Thanh toán</p>
          </div>
          <button
            onClick={onClose}
            className="relative z-10 w-8 h-8 flex items-center justify-center rounded-xl bg-white/5 hover:bg-white/10 text-gray-400 hover:text-white transition-all hover:rotate-90 duration-300"
          >
            <CloseIcon />
          </button>
        </div>

        {/* Balance Card */}
        <div className="mx-6 mt-5 bg-gradient-to-br from-[#1a1a1a] to-[#141414] border border-[#c6ff00]/25 rounded-2xl p-5 relative overflow-hidden">
          <div className="absolute top-0 right-0 w-32 h-32 bg-[#c6ff00] blur-[80px] opacity-10 pointer-events-none" />
          <p className="text-[11px] text-gray-300 font-semibold uppercase tracking-widest">Số dư khả dụng</p>
          <p className="text-3xl font-black text-[#c6ff00] mt-1 drop-shadow-[0_0_20px_rgba(198,255,0,0.4)]">
            {formatVnd(walletBalance)}
          </p>
          <p className="text-[11px] text-gray-400 mt-1.5">{transactions.length} giao dịch đã ghi nhận</p>
        </div>

        {/* Deposit / Withdraw Switch Tabs */}
        <div className="mx-6 mt-4 grid grid-cols-2 gap-2 p-1 rounded-xl bg-[#161616] border border-white/10">
          <button
            type="button"
            onClick={() => switchTab("deposit")}
            className={`py-2 rounded-lg text-xs font-extrabold transition-all ${
              !isWithdrawTab
                ? "bg-[#c6ff00] text-[#0f0f0f] shadow-[0_0_12px_rgba(198,255,0,0.3)]"
                : "text-gray-300 hover:text-white"
            }`}
          >
            + Nạp tiền
          </button>
          <button
            type="button"
            onClick={() => switchTab("withdraw")}
            className={`py-2 rounded-lg text-xs font-extrabold transition-all ${
              isWithdrawTab
                ? "bg-amber-400 text-[#0f0f0f] shadow-[0_0_12px_rgba(251,191,36,0.3)]"
                : "text-gray-300 hover:text-white"
            }`}
          >
            − Rút tiền
          </button>
        </div>

        {/* Action Section (Deposit or Withdraw) */}
        <div className="mx-6 mt-4 relative">
          <div className="flex items-center justify-between mb-2.5">
            <p className="text-[11px] font-bold text-gray-300 uppercase tracking-widest">
              {isWithdrawTab ? "Số tiền muốn rút" : "Chọn mệnh giá nạp"}
            </p>
            {isWithdrawTab && walletBalance > 0 && (
              <button
                type="button"
                onClick={() => { setCustomAmt(String(walletBalance)); setPreset(null); setActionError(""); }}
                className="text-[11px] font-bold text-amber-300 hover:text-amber-200 underline"
              >
                Rút tất cả ({formatVnd(walletBalance)})
              </button>
            )}
          </div>

          {/* Preset grid */}
          <div className="grid grid-cols-4 gap-2 mb-3">
            {(isWithdrawTab ? WITHDRAW_PRESETS : DEPOSIT_PRESETS).map((p) => (
              <PresetBtn
                key={p}
                amount={p}
                accent={isWithdrawTab ? "#fbbf24" : "#c6ff00"}
                selected={selectedPreset === p && !customAmt}
                onClick={(v) => { setPreset(v); setCustomAmt(""); setActionError(""); }}
              />
            ))}
          </div>

          {/* Custom input */}
          <div className="bg-[#1a1a1a] border border-white/10 rounded-xl px-4 py-2.5 flex items-center gap-2 mb-3 focus-within:border-[#c6ff00]/40 transition-colors">
            <input
              type="number"
              min="1000"
              step="1000"
              placeholder={isWithdrawTab ? "Nhập số tiền rút..." : "Nhập số tiền nạp..."}
              value={customAmt}
              onChange={(e) => { setCustomAmt(e.target.value); setPreset(null); setActionError(""); }}
              className="flex-1 bg-transparent text-sm text-white focus:outline-none placeholder-gray-500"
            />
            <span className="text-gray-400 text-xs font-bold">VNĐ</span>
          </div>

          {/* Withdraw destination selector */}
          {isWithdrawTab && (
            <div className="mb-3">
              <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-1.5">
                Nhận tiền qua
              </p>
              <div className="grid grid-cols-4 gap-1.5">
                {WITHDRAW_METHODS.map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setWithdrawDest(m)}
                    className={`py-1.5 px-1 rounded-lg text-[10px] font-bold border transition-all truncate ${
                      withdrawDest === m
                        ? "bg-amber-400/20 text-amber-200 border-amber-400/50"
                        : "bg-white/5 text-gray-300 border-white/10 hover:border-white/25"
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Error warning */}
          {(insufficientBalance || actionError) && (
            <p className="text-xs text-red-400 font-semibold mb-2.5">
              {insufficientBalance
                ? `Số dư không đủ (tối đa ${formatVnd(walletBalance)})`
                : actionError}
            </p>
          )}

          {/* Submit button */}
          <button
            type="button"
            onClick={handleSubmit}
            disabled={!activeAmount || activeAmount <= 0 || insufficientBalance || isProcessing}
            className={`w-full py-3 rounded-xl font-extrabold text-sm transition-all duration-300 relative overflow-hidden ${
              activeAmount && activeAmount > 0 && !insufficientBalance && !isProcessing
                ? isWithdrawTab
                  ? "bg-amber-400 text-[#0f0f0f] shadow-[0_0_18px_rgba(251,191,36,0.35)] hover:scale-[1.02] active:scale-[0.98]"
                  : "bg-[#c6ff00] text-[#0f0f0f] shadow-[0_0_18px_rgba(198,255,0,0.35)] hover:scale-[1.02] active:scale-[0.98]"
                : "bg-[#1e1e1e] text-gray-500 cursor-not-allowed border border-white/5"
            }`}
          >
            {isProcessing
              ? "Đang xử lý…"
              : isWithdrawTab
                ? activeAmount ? `Rút ${formatVnd(activeAmount)} về ${withdrawDest}` : "Chọn số tiền rút"
                : activeAmount ? `Nạp ${formatVnd(activeAmount)}` : "Chọn số tiền nạp"}
          </button>

          {/* Transfer / QR overlay */}
          {overlayMode && (
            <TransferOverlay
              mode={overlayMode}
              amount={activeAmount}
              destination={withdrawDest}
              onSuccess={handleOverlaySuccess}
              onFail={handleOverlayFail}
            />
          )}
        </div>

        {/* Divider */}
        <div className="mx-6 mt-4 h-px bg-white/10" />

        {/* Transactions */}
        <div className="flex-1 overflow-y-auto px-6 pt-3.5 pb-6" style={{ scrollbarWidth: "none" }}>
          <p className="text-[11px] font-bold text-gray-300 uppercase tracking-widest mb-2.5">
            Lịch sử giao dịch
          </p>
          {transactions.length === 0 ? (
            <div className="flex flex-col items-center justify-center text-center gap-2 py-8 border border-dashed border-white/10 rounded-2xl bg-white/[0.02]">
              <span className="text-2xl opacity-30">₫</span>
              <p className="text-xs text-gray-400">Chưa có giao dịch nào</p>
            </div>
          ) : (
            <div className="flex flex-col">
              {transactions.map((tx) => (
                <TxRow key={tx.id} tx={tx} />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default WalletPanel;
