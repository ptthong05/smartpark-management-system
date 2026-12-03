import { useState, useEffect, useCallback, useRef } from "react";
import { supabase } from "../supabaseClient";

/**
 * useWallet — manages wallet balance + transactions for the logged-in user.
 * Provides real-time updates via Supabase subscriptions.
 */
export const useWallet = (session) => {
  const [walletBalance, setWalletBalance] = useState(0);
  const [transactions, setTransactions] = useState([]);
  const [walletLoading, setWalletLoading] = useState(true);
  const walletBalanceRef = useRef(0);

  const userId = session?.user?.id;

  // ── Fetch wallet balance ─────────────────────────────────────────────────
  const fetchWallet = useCallback(async () => {
    if (!userId) return;
    const { data, error } = await supabase
      .from("wallets")
      .select("balance")
      .eq("user_id", userId)
      .single();

    if (error && error.code === "PGRST116") {
      // Wallet row doesn't exist yet — create it
      await supabase.from("wallets").insert({ user_id: userId, balance: 0 });
      walletBalanceRef.current = 0;
      setWalletBalance(0);
    } else if (!error && data) {
      const bal = Number(data.balance);
      walletBalanceRef.current = bal;
      setWalletBalance(bal);
    }
    setWalletLoading(false);
  }, [userId]);

  // ── Fetch transaction history ────────────────────────────────────────────
  const fetchTransactions = useCallback(async () => {
    if (!userId) return;
    const { data, error } = await supabase
      .from("transactions")
      .select("*")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(50);

    if (!error && data) setTransactions(data);
  }, [userId]);

  // ── Initial fetch + real-time subscriptions ──────────────────────────────
  useEffect(() => {
    if (!userId) return;
    fetchWallet();
    fetchTransactions();

    const walletChannel = supabase
      .channel(`wallet:${userId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "wallets", filter: `user_id=eq.${userId}` },
        () => fetchWallet()
      )
      .subscribe();

    const txChannel = supabase
      .channel(`transactions:${userId}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "transactions", filter: `user_id=eq.${userId}` },
        () => fetchTransactions()
      )
      .subscribe();

    return () => {
      supabase.removeChannel(walletChannel);
      supabase.removeChannel(txChannel);
    };
  }, [userId, fetchWallet, fetchTransactions]);

  // ── addMoney — credit wallet after recharge or parking fee collection ────
  const addMoney = useCallback(
    async (amount, description = "Nạp tiền vào ví") => {
      if (!userId) throw new Error("Bạn chưa đăng nhập");
      if (amount <= 0) throw new Error("Số tiền không hợp lệ");

      const newBalance = walletBalanceRef.current + amount;
      walletBalanceRef.current = newBalance;
      setWalletBalance(newBalance);

      const { error: walletErr } = await supabase
        .from("wallets")
        .update({ balance: newBalance, updated_at: new Date().toISOString() })
        .eq("user_id", userId);

      if (walletErr) throw new Error(walletErr.message);

      await supabase.from("transactions").insert({
        user_id: userId,
        type: "credit",
        amount,
        description,
      });

      fetchTransactions();
    },
    [userId, fetchTransactions]
  );

  // ── withdrawMoney — debit wallet when user withdraws funds ───────────────
  const withdrawMoney = useCallback(
    async (amount, destination = "Ngân hàng / MoMo") => {
      if (!userId) throw new Error("Bạn chưa đăng nhập");
      if (!amount || amount <= 0) throw new Error("Số tiền rút không hợp lệ");
      if (walletBalanceRef.current < amount) {
        throw new Error(
          `Số dư ví không đủ. Hiện có ${walletBalanceRef.current.toLocaleString("vi-VN")} VNĐ.`
        );
      }

      const newBalance = walletBalanceRef.current - amount;
      walletBalanceRef.current = newBalance;
      setWalletBalance(newBalance);

      const { error: walletErr } = await supabase
        .from("wallets")
        .update({ balance: newBalance, updated_at: new Date().toISOString() })
        .eq("user_id", userId);

      if (walletErr) throw new Error(walletErr.message);

      await supabase.from("transactions").insert({
        user_id: userId,
        type: "debit",
        amount,
        description: `Rút tiền · ${destination}`,
      });

      fetchTransactions();
    },
    [userId, fetchTransactions]
  );

  // ── deductWallet — debit wallet for booking / overtime ───────────────────
  const deductWallet = useCallback(
    async (amount, bookingId = null, description = "Thanh toán đỗ xe") => {
      if (!userId) throw new Error("Bạn chưa đăng nhập");
      if (walletBalance < amount)
        throw new Error(
          `Số dư ví không đủ. Cần ${amount.toLocaleString("vi-VN")} VNĐ, hiện có ${walletBalance.toLocaleString("vi-VN")} VNĐ.`
        );

      const newBalance = walletBalance - amount;
      const { error: walletErr } = await supabase
        .from("wallets")
        .update({ balance: newBalance, updated_at: new Date().toISOString() })
        .eq("user_id", userId);

      if (walletErr) throw new Error(walletErr.message);

      await supabase.from("transactions").insert({
        user_id: userId,
        booking_id: bookingId,
        type: "debit",
        amount,
        description,
      });

      setWalletBalance(newBalance);
      fetchTransactions();
    },
    [userId, walletBalance, fetchTransactions]
  );

  // ── processRefund — credit wallet for cancellations / early exit ─────────
  const processRefund = useCallback(
    async (amount, bookingId = null, description = "Hoàn tiền") => {
      if (!userId) throw new Error("Bạn chưa đăng nhập");
      if (amount <= 0) return;

      const newBalance = walletBalance + amount;
      const { error: walletErr } = await supabase
        .from("wallets")
        .update({ balance: newBalance, updated_at: new Date().toISOString() })
        .eq("user_id", userId);

      if (walletErr) throw new Error(walletErr.message);

      await supabase.from("transactions").insert({
        user_id: userId,
        booking_id: bookingId,
        type: "refund",
        amount,
        description,
      });

      setWalletBalance(newBalance);
      fetchTransactions();
    },
    [userId, walletBalance, fetchTransactions]
  );

  return {
    walletBalance,
    transactions,
    walletLoading,
    addMoney,
    withdrawMoney,
    deductWallet,
    processRefund,
    fetchWallet,
  };
};
