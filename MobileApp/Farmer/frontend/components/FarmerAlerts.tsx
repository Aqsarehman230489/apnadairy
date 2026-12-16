// Pop-ups for the farmer on every tab:
// - a new offer for the milk: Accept / Reject (with a simple reason)
// - money sent by the shop: "Yes, I got it" / "No, not received"
// Checks every 8 seconds and when the app comes back to the front, newest first.
// "Later" hides a pop-up for 3 hours (kept on the web, so a page reload does not bring it back).

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { acceptSale, listSales, offerExpired, refuseSale, type SaleRecord } from '@farmer/services/salesService';
import { confirmPayment, disputePayment, getPayments, type PaymentRecord } from '@farmer/services/paymentService';
import { useTheme } from '@shared/theme/ThemeContext';
import { useLanguage } from '@shared/i18n/LanguageContext';

const STR = {
  offersTitle: { en: 'New offer for your milk', ur: 'آپ کے دودھ کی نئی پیشکش' },
  litres: { en: 'litres', ur: 'لیٹر' },
  perLitre: { en: 'per litre', ur: 'فی لیٹر' },
  accept: { en: 'Accept', ur: 'قبول کریں' },
  reject: { en: 'Reject', ur: 'رد کریں' },
  later: { en: 'Later', ur: 'بعد میں' },
  why: { en: 'Why are you rejecting?', ur: 'آپ کیوں رد کر رہے ہیں؟' },
  rPrice: { en: 'Price is too low', ur: 'قیمت بہت کم ہے' },
  rTest: { en: 'The test is wrong', ur: 'ٹیسٹ غلط ہے' },
  rElse: { en: 'I will sell elsewhere', ur: 'میں کہیں اور بیچوں گا' },
  back: { en: 'Back', ur: 'واپس' },
  gotMoney: { en: 'Did the money reach you?', ur: 'کیا رقم آپ کو مل گئی؟' },
  yesGot: { en: 'Yes, I got it', ur: 'جی ہاں، مل گئی' },
  noGot: { en: 'No, not received', ur: 'نہیں، نہیں ملی' },
  sent: { en: 'sent you', ur: 'نے آپ کو بھیجے' },
  good: { en: 'Milk test: good', ur: 'دودھ کا ٹیسٹ: اچھا' },
  water: { en: 'Water found in the milk, so the price is lower', ur: 'دودھ میں پانی پایا گیا، اس لیے قیمت کم ہے' },
  error: { en: 'Something went wrong. Try again.', ur: 'کچھ غلط ہو گیا۔ دوبارہ کوشش کریں۔' },
};

export type FarmerPopup = { kind: 'offer'; s: SaleRecord } | { kind: 'payment'; p: PaymentRecord };

// other screens (Home) refresh when the farmer answers, and can open a pop-up themselves
const listeners = new Set<() => void>();
export function onFarmerChanged(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
const changed = () => listeners.forEach((fn) => fn());
let opener: ((it: FarmerPopup, rejecting?: boolean) => void) | null = null;
export function openFarmerPopup(it: FarmerPopup, rejecting = false): void {
  opener?.(it, rejecting);
}

const LATER_KEY = 'apnadairy.farmer.popups';
const LATER_MS = 3 * 3600 * 1000;
let memLater: Record<string, number> = {};
function store(): Storage | null {
  try { return (globalThis as { localStorage?: Storage }).localStorage ?? null; } catch { return null; }
}
function readLater(): Record<string, number> {
  const ls = store();
  if (!ls) return memLater;
  try { return JSON.parse(ls.getItem(LATER_KEY) || '{}') as Record<string, number>; } catch { return memLater; }
}
function markLater(id: string): void {
  const m = { ...readLater(), [id]: Date.now() };
  for (const k of Object.keys(m)) if (Date.now() - m[k] > LATER_MS) delete m[k];
  memLater = m;
  try { store()?.setItem(LATER_KEY, JSON.stringify(m)); } catch { /* fine, kept in memory */ }
}
const isLater = (id: string) => { const at = readLater()[id]; return !!at && Date.now() - at < LATER_MS; };

const popupId = (it: FarmerPopup) => (it.kind === 'offer' ? it.s.id : it.p.id);
const popupTime = (it: FarmerPopup) =>
  new Date(it.kind === 'offer' ? it.s.collected_at ?? 0 : it.p.createdAt || it.p.date || 0).getTime() || 0;

const rs = (n: number | null | undefined) => `Rs ${Math.round(Number(n ?? 0)).toLocaleString('en-PK')}`;
const litresText = (n: number | null | undefined) => `${Math.round(Number(n ?? 0) * 10) / 10}`;

export function FarmerAlerts(): React.JSX.Element {
  const { colors: c } = useTheme();
  const { t, isRTL } = useLanguage();
  const S = useMemo(() => makeStyles(c, isRTL), [c, isRTL]);
  const [popup, setPopup] = useState<FarmerPopup | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const openRef = useRef<FarmerPopup | null>(null);
  openRef.current = popup;

  const check = useCallback(async () => {
    if (openRef.current) return;
    const [s, p] = await Promise.all([listSales().catch(() => [] as SaleRecord[]), getPayments().catch(() => [] as PaymentRecord[])]);
    const waiting: FarmerPopup[] = [
      ...s.filter((x) => x.status === 'offered' && !offerExpired(x)).map((x) => ({ kind: 'offer' as const, s: x })),
      ...p.filter((x) => x.rawStatus === 'sent').map((x) => ({ kind: 'payment' as const, p: x })),
    ].sort((a, b) => popupTime(b) - popupTime(a));
    const next = waiting.find((it) => !isLater(popupId(it)));
    if (next && !openRef.current) { setRejecting(false); setErr(''); setPopup(next); }
  }, []);

  useEffect(() => {
    opener = (it, rej = false) => { setErr(''); setRejecting(rej); setPopup(it); };
    void check();
    const timer = setInterval(() => { void check(); }, 8000);
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') void check(); });
    return () => { opener = null; clearInterval(timer); sub.remove(); };
  }, [check]);

  const close = () => { openRef.current = null; setPopup(null); setRejecting(false); setErr(''); };
  const later = () => {
    if (popup) markLater(popupId(popup));
    close();
    setTimeout(() => { void check(); }, 400);
  };
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true); setErr('');
    try {
      await fn();
      close();
      changed();
      setTimeout(() => { void check(); }, 600);
    } catch (e) {
      setErr((e as Error)?.message || t(STR.error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible={!!popup} transparent animationType="fade" onRequestClose={later}>
      <View style={S.backdrop}>
        <View style={S.modal}>
          {popup?.kind === 'offer' && !rejecting && (
            <>
              <Ionicons name="water" size={34} color={c.primary} style={{ alignSelf: 'center' }} />
              <Text style={S.modalTitle}>{t(STR.offersTitle)}</Text>
              <Text style={S.modalShop}>{popup.s.manager_name}</Text>
              <Text style={S.modalBig}>{rs(popup.s.total_amount)}</Text>
              <Text style={S.modalLine}>{litresText(popup.s.quantity_l)} {t(STR.litres)} × {rs(popup.s.price_per_l)} {t(STR.perLitre)}</Text>
              <Text style={[S.modalLine, { color: Number(popup.s.water_pct ?? 0) >= 10 ? c.redText : c.greenText }]}>
                {Number(popup.s.water_pct ?? 0) >= 10 ? t(STR.water) : t(STR.good)}
              </Text>
              {!!err && <Text style={S.err}>{err}</Text>}
              <View style={S.modalButtons}>
                <BigButton label={t(STR.accept)} icon="checkmark" color={c.success} disabled={busy} onPress={() => act(() => acceptSale(popup.s.id))} />
                <BigButton label={t(STR.reject)} icon="close" color={c.danger} disabled={busy} onPress={() => setRejecting(true)} />
              </View>
              <Pressable onPress={later} style={S.laterBtn}><Text style={S.link}>{t(STR.later)}</Text></Pressable>
            </>
          )}
          {popup?.kind === 'offer' && rejecting && (
            <>
              <Text style={S.modalTitle}>{t(STR.why)}</Text>
              {[STR.rPrice, STR.rTest, STR.rElse].map((r) => (
                <Pressable key={r.en} disabled={busy} onPress={() => act(() => refuseSale(popup.s.id, r.en))} style={[S.reason, { borderColor: c.danger }]}>
                  <Text style={[S.reasonText, { color: c.redText }]}>{t(r)}</Text>
                </Pressable>
              ))}
              {!!err && <Text style={S.err}>{err}</Text>}
              <Pressable onPress={() => setRejecting(false)} style={S.laterBtn}><Text style={S.link}>{t(STR.back)}</Text></Pressable>
            </>
          )}
          {popup?.kind === 'payment' && (
            <>
              <Ionicons name="wallet" size={34} color={c.primary} style={{ alignSelf: 'center' }} />
              <Text style={S.modalTitle}>{t(STR.gotMoney)}</Text>
              <Text style={S.modalShop}>{popup.p.managerName} {t(STR.sent)}</Text>
              <Text style={S.modalBig}>{rs(popup.p.amount)}</Text>
              <Text style={S.modalLine}>{popup.p.method}{popup.p.reference ? ` · ${popup.p.reference}` : ''}</Text>
              {!!err && <Text style={S.err}>{err}</Text>}
              <View style={S.modalButtons}>
                <BigButton label={t(STR.yesGot)} icon="checkmark" color={c.success} disabled={busy} onPress={() => act(() => confirmPayment(popup.p.id))} />
                <BigButton label={t(STR.noGot)} icon="close" color={c.danger} disabled={busy} onPress={() => act(() => disputePayment(popup.p.id, 'The money did not reach me.'))} />
              </View>
              <Pressable onPress={later} style={S.laterBtn}><Text style={S.link}>{t(STR.later)}</Text></Pressable>
            </>
          )}
        </View>
      </View>
    </Modal>
  );
}

export function BigButton({ label, icon, color, onPress, disabled }: { label: string; icon: string; color: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={label}
      style={({ pressed }) => [btn.base, { backgroundColor: color, opacity: disabled ? 0.5 : pressed ? 0.8 : 1 }]}>
      <Ionicons name={icon as never} size={20} color="#ffffff" />
      <Text style={btn.text}>{label}</Text>
    </Pressable>
  );
}
const btn = StyleSheet.create({
  base: { flex: 1, minHeight: 52, borderRadius: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 10 },
  text: { color: '#ffffff', fontSize: 16, fontFamily: 'BricolageGrotesque_700Bold' },
});

const makeStyles = (c: ReturnType<typeof useTheme>['colors'], rtl: boolean) => StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center', padding: 20 },
  modal: { width: '100%', maxWidth: 380, backgroundColor: c.surface, borderRadius: 22, padding: 20, gap: 8 },
  modalTitle: { fontSize: 19, color: c.text, fontFamily: 'BricolageGrotesque_700Bold', textAlign: 'center' },
  modalShop: { fontSize: 15, color: c.textMuted, fontFamily: 'BricolageGrotesque_600SemiBold', textAlign: 'center' },
  modalBig: { fontSize: 34, color: c.greenText, fontFamily: 'BricolageGrotesque_700Bold', textAlign: 'center' },
  modalLine: { fontSize: 15, color: c.text, fontFamily: 'BricolageGrotesque_400Regular', textAlign: 'center' },
  modalButtons: { flexDirection: rtl ? 'row-reverse' : 'row', gap: 10, marginTop: 10 },
  laterBtn: { alignSelf: 'center', paddingVertical: 10 },
  link: { color: c.primary, fontSize: 15, fontFamily: 'BricolageGrotesque_700Bold' },
  reason: { borderWidth: 2, borderRadius: 14, paddingVertical: 14, alignItems: 'center' },
  reasonText: { fontSize: 16, fontFamily: 'BricolageGrotesque_700Bold' },
  err: { color: c.redText, fontSize: 14, textAlign: 'center' },
});
