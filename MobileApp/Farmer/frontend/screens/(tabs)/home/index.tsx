// Farmer Home: kept very simple for farmers.
// 1. A pop-up for each new offer (Accept / Reject) and each payment (Yes, I got it / No).
// 2. Offers and payments that wait for an answer, with big buttons.
// 3. This month's milk and money, the farmer's shop, the last few sales.
// A big English / اردو switch sits at the top. Every word has an Urdu version.

import React, { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Linking, Modal, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { getDashboardSummary, type DashboardManager } from '@farmer/services/dashboardService';
import { acceptSale, listSales, offerExpired, refuseSale, type SaleRecord } from '@farmer/services/salesService';
import { confirmPayment, disputePayment, getPayments, type PaymentRecord } from '@farmer/services/paymentService';
import { useTheme } from '@shared/theme/ThemeContext';
import { useLanguage } from '@shared/i18n/LanguageContext';
import { Logo } from '@shared/components/common/Logo';

const STR = {
  hello: { en: 'Assalam-o-Alaikum', ur: 'السلام علیکم' },
  offersTitle: { en: 'New offer for your milk', ur: 'آپ کے دودھ کی نئی پیشکش' },
  offersWaiting: { en: 'Offers waiting for you', ur: 'آپ کے جواب کی منتظر پیشکشیں' },
  paymentsWaiting: { en: 'Money sent to you', ur: 'آپ کو بھیجی گئی رقم' },
  litres: { en: 'litres', ur: 'لیٹر' },
  perLitre: { en: 'per litre', ur: 'فی لیٹر' },
  total: { en: 'Total', ur: 'کل رقم' },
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
  thisMonth: { en: 'Milk sold this month', ur: 'اس مہینے بیچا گیا دودھ' },
  received: { en: 'Money received', ur: 'وصول شدہ رقم' },
  toReceive: { en: 'Money still to come', ur: 'ابھی ملنے والی رقم' },
  myShop: { en: 'My shop', ur: 'میری دکان' },
  call: { en: 'Call', ur: 'کال کریں' },
  noShop: { en: 'You are not linked to a shop yet.', ur: 'آپ ابھی کسی دکان سے منسلک نہیں ہیں۔' },
  findShop: { en: 'Find a shop near you', ur: 'قریب کی دکان تلاش کریں' },
  recent: { en: 'My last sales', ur: 'میری آخری فروخت' },
  seeAll: { en: 'See all', ur: 'سب دیکھیں' },
  none: { en: 'No sales yet. Take your milk to your shop to be tested.', ur: 'ابھی کوئی فروخت نہیں۔ اپنا دودھ ٹیسٹ کے لیے دکان پر لے جائیں۔' },
  sPaid: { en: 'Paid', ur: 'ادا شدہ' },
  sUnpaid: { en: 'Waiting for money', ur: 'رقم کا انتظار' },
  sOffer: { en: 'Answer the offer', ur: 'پیشکش کا جواب دیں' },
  sNo: { en: 'Not sold', ur: 'نہیں بکا' },
  good: { en: 'Milk test: good', ur: 'دودھ کا ٹیسٹ: اچھا' },
  water: { en: 'Water found in the milk, so the price is lower', ur: 'دودھ میں پانی پایا گیا، اس لیے قیمت کم ہے' },
  done: { en: 'Done', ur: 'ہو گیا' },
  error: { en: 'Something went wrong. Try again.', ur: 'کچھ غلط ہو گیا۔ دوبارہ کوشش کریں۔' },
};

const rs = (n: number | null | undefined) => `Rs ${Math.round(Number(n ?? 0)).toLocaleString('en-PK')}`;
const litresText = (n: number | null | undefined) => `${Math.round(Number(n ?? 0) * 10) / 10}`;
function shortDate(iso: string | null | undefined, ur: boolean): string {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleDateString(ur ? 'ur-PK' : 'en-GB', { day: 'numeric', month: 'short' });
}

export default function FarmerHomeScreen(): React.JSX.Element {
  const { colors: c } = useTheme();
  const { t, lang, setLang, isRTL } = useLanguage();
  const router = useRouter();
  const S = useMemo(() => makeStyles(c, isRTL), [c, isRTL]);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [name, setName] = useState('');
  const [shop, setShop] = useState<DashboardManager | null>(null);
  const [sales, setSales] = useState<SaleRecord[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [popup, setPopup] = useState<{ kind: 'offer'; s: SaleRecord } | { kind: 'payment'; p: PaymentRecord } | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [skipped, setSkipped] = useState<string[]>([]);

  const offers = sales.filter((s) => s.status === 'offered' && !offerExpired(s));
  const waitingPay = payments.filter((p) => p.rawStatus === 'sent');

  const load = useCallback(async (showPopup: boolean) => {
    try {
      const [d, s, p] = await Promise.all([getDashboardSummary().catch(() => null), listSales().catch(() => []), getPayments().catch(() => [])]);
      setName(d?.farmerName ?? '');
      setShop(d?.manager ?? null);
      setSales(s);
      setPayments(p);
      if (showPopup) {
        const o = s.find((x) => x.status === 'offered' && !offerExpired(x));
        const pay = p.find((x) => x.rawStatus === 'sent');
        if (o) setPopup({ kind: 'offer', s: o });
        else if (pay) setPopup({ kind: 'payment', p: pay });
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { void load(true); }, [load]));

  const close = () => { setPopup(null); setRejecting(false); setErr(''); };
  const next = (doneId: string, skip: string[] = skipped) => {
    // after one answer (or "later"), show the next thing that waits (if any)
    const o = offers.find((x) => x.id !== doneId && !skip.includes(x.id));
    const pay = waitingPay.find((x) => x.id !== doneId && !skip.includes(x.id));
    setRejecting(false); setErr('');
    setPopup(o ? { kind: 'offer', s: o } : pay ? { kind: 'payment', p: pay } : null);
  };
  const act = async (id: string, fn: () => Promise<unknown>) => {
    setBusy(true); setErr('');
    try { await fn(); await load(false); next(id); } catch (e) { setErr((e as Error)?.message || t(STR.error)); } finally { setBusy(false); }
  };

  const month = new Date().toISOString().slice(0, 7);
  const soldMonth = sales.filter((s) => s.status === 'accepted' && (s.collected_at ?? '').slice(0, 7) === month);
  const litresMonth = soldMonth.reduce((a, s) => a + Number(s.quantity_l ?? 0), 0);
  const receivedMonth = payments.filter((p) => p.rawStatus === 'confirmed' && p.date.slice(0, 7) === month).reduce((a, p) => a + p.amount, 0);
  const toCome = sales.filter((s) => s.status === 'accepted' && s.payment !== 'paid').reduce((a, s) => a + Number(s.total_amount ?? 0), 0)
    + waitingPay.reduce((a, p) => a + p.amount, 0);
  const recent = sales.filter((s) => s.status !== 'offered' || !offerExpired(s)).slice(0, 5);

  const status = (s: SaleRecord) =>
    s.status === 'offered' ? { text: t(STR.sOffer), bg: c.amberTint, fg: c.yellowText }
      : s.status === 'accepted' && s.payment === 'paid' ? { text: t(STR.sPaid), bg: c.successTint, fg: c.greenText }
        : s.status === 'accepted' ? { text: t(STR.sUnpaid), bg: c.blueTint, fg: c.blueText }
          : { text: t(STR.sNo), bg: c.dangerTint, fg: c.redText };

  return (
    <SafeAreaView style={S.safe} edges={['top']}>
      <View style={S.header}>
        <View style={S.brand}><Logo size={30} /><Text style={S.brandText}>ApnaDairy</Text></View>
        <Pressable onPress={() => setLang(lang === 'ur' ? 'en' : 'ur')} style={S.langBtn} accessibilityRole="button" accessibilityLabel="Language">
          <Ionicons name="language-outline" size={18} color={c.primaryDeep} />
          <Text style={S.langText}>{lang === 'ur' ? 'English' : 'اردو'}</Text>
        </Pressable>
        <Pressable onPress={() => router.push('/notifications' as never)} hitSlop={8} style={S.bell} accessibilityLabel="Notifications">
          <Ionicons name="notifications-outline" size={22} color={c.white} />
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={S.body} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load(false); }} />}>
        <Text style={S.hello}>{t(STR.hello)}{name ? `, ${name.split(' ')[0]}` : ''}</Text>
        {loading && <ActivityIndicator style={{ marginTop: 30 }} color={c.primary} />}

        {offers.length > 0 && (
          <View style={[S.box, { borderColor: c.gYellow, backgroundColor: c.amberTint }]}>
            <Text style={S.boxTitle}>{t(STR.offersWaiting)} ({offers.length})</Text>
            {offers.map((o) => (
              <View key={o.id} style={S.item}>
                <Text style={S.itemMain}>{o.manager_name}</Text>
                <Text style={S.itemSub}>{litresText(o.quantity_l)} {t(STR.litres)} × {rs(o.price_per_l)} = <Text style={S.bold}>{rs(o.total_amount)}</Text></Text>
                <View style={S.row}>
                  <BigButton label={t(STR.accept)} icon="checkmark" color={c.success} onPress={() => setPopup({ kind: 'offer', s: o })} />
                  <BigButton label={t(STR.reject)} icon="close" color={c.danger} onPress={() => { setPopup({ kind: 'offer', s: o }); setRejecting(true); }} />
                </View>
              </View>
            ))}
          </View>
        )}

        {waitingPay.length > 0 && (
          <View style={[S.box, { borderColor: c.gBlue, backgroundColor: c.blueTint }]}>
            <Text style={S.boxTitle}>{t(STR.paymentsWaiting)} ({waitingPay.length})</Text>
            {waitingPay.map((p) => (
              <View key={p.id} style={S.item}>
                <Text style={S.itemMain}>{p.managerName} {t(STR.sent)} <Text style={S.bold}>{rs(p.amount)}</Text></Text>
                <Text style={S.itemSub}>{p.method}{p.reference ? ` · ${p.reference}` : ''} · {shortDate(p.date, lang === 'ur')}</Text>
                <Text style={[S.itemSub, S.bold]}>{t(STR.gotMoney)}</Text>
                <View style={S.row}>
                  <BigButton label={t(STR.yesGot)} icon="checkmark" color={c.success} onPress={() => act(p.id, () => confirmPayment(p.id))} disabled={busy} />
                  <BigButton label={t(STR.noGot)} icon="close" color={c.danger} onPress={() => act(p.id, () => disputePayment(p.id, 'The money did not reach me.'))} disabled={busy} />
                </View>
              </View>
            ))}
          </View>
        )}

        <View style={S.tiles}>
          <View style={[S.tile, { backgroundColor: c.greenTint }]}>
            <Text style={S.tileLabel}>{t(STR.thisMonth)}</Text>
            <Text style={[S.tileValue, { color: c.greenText }]}>{litresText(litresMonth)} L</Text>
          </View>
          <View style={[S.tile, { backgroundColor: c.yellowTint }]}>
            <Text style={S.tileLabel}>{t(STR.received)}</Text>
            <Text style={[S.tileValue, { color: c.yellowText }]}>{rs(receivedMonth)}</Text>
            {toCome > 0 && <Text style={S.tileSub}>{t(STR.toReceive)}: {rs(toCome)}</Text>}
          </View>
        </View>

        <View style={S.card}>
          <Text style={S.cardTitle}>{t(STR.myShop)}</Text>
          {shop ? (
            <View style={S.shopRow}>
              <View style={{ flex: 1 }}>
                <Text style={S.itemMain}>{shop.shopName || shop.name}</Text>
                {!!shop.phone && <Text style={S.itemSub}>{shop.phone}</Text>}
              </View>
              {!!shop.phone && (
                <Pressable onPress={() => Linking.openURL(`tel:${shop.phone}`)} style={[S.smallBtn, { backgroundColor: c.primary }]}>
                  <Ionicons name="call" size={16} color={c.white} /><Text style={S.smallBtnText}>{t(STR.call)}</Text>
                </Pressable>
              )}
            </View>
          ) : (
            <>
              <Text style={S.itemSub}>{t(STR.noShop)}</Text>
              <Pressable onPress={() => router.push('/(tabs)/managers' as never)} style={[S.wideBtn, { backgroundColor: c.primary }]}>
                <Ionicons name="storefront-outline" size={18} color={c.white} /><Text style={S.smallBtnText}>{t(STR.findShop)}</Text>
              </Pressable>
            </>
          )}
        </View>

        <View style={S.card}>
          <View style={S.shopRow}>
            <Text style={[S.cardTitle, { flex: 1 }]}>{t(STR.recent)}</Text>
            <Pressable onPress={() => router.push('/(tabs)/milk' as never)} hitSlop={8}><Text style={S.link}>{t(STR.seeAll)}</Text></Pressable>
          </View>
          {!loading && recent.length === 0 && <Text style={S.itemSub}>{t(STR.none)}</Text>}
          {recent.map((s) => {
            const st = status(s);
            return (
              <View key={s.id} style={S.saleRow}>
                <View style={{ flex: 1 }}>
                  <Text style={S.itemMain}>{litresText(s.quantity_l)} L · {rs(s.total_amount)}</Text>
                  <Text style={S.itemSub}>{shortDate(s.collected_at, lang === 'ur')} · {s.manager_name}</Text>
                </View>
                <View style={[S.pill, { backgroundColor: st.bg }]}><Text style={[S.pillText, { color: st.fg }]}>{st.text}</Text></View>
              </View>
            );
          })}
        </View>
      </ScrollView>

      <Modal visible={!!popup} transparent animationType="fade" onRequestClose={close}>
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
                  <BigButton label={t(STR.accept)} icon="checkmark" color={c.success} disabled={busy} onPress={() => act(popup.s.id, () => acceptSale(popup.s.id))} />
                  <BigButton label={t(STR.reject)} icon="close" color={c.danger} disabled={busy} onPress={() => setRejecting(true)} />
                </View>
                <Pressable onPress={() => { const sk = [...skipped, popup.s.id]; setSkipped(sk); next(popup.s.id, sk); }} style={S.laterBtn}><Text style={S.link}>{t(STR.later)}</Text></Pressable>
              </>
            )}
            {popup?.kind === 'offer' && rejecting && (
              <>
                <Text style={S.modalTitle}>{t(STR.why)}</Text>
                {[STR.rPrice, STR.rTest, STR.rElse].map((r) => (
                  <Pressable key={r.en} disabled={busy} onPress={() => act(popup.s.id, () => refuseSale(popup.s.id, r.en))} style={[S.reason, { borderColor: c.danger }]}>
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
                  <BigButton label={t(STR.yesGot)} icon="checkmark" color={c.success} disabled={busy} onPress={() => act(popup.p.id, () => confirmPayment(popup.p.id))} />
                  <BigButton label={t(STR.noGot)} icon="close" color={c.danger} disabled={busy} onPress={() => act(popup.p.id, () => disputePayment(popup.p.id, 'The money did not reach me.'))} />
                </View>
                <Pressable onPress={() => { const sk = [...skipped, popup.p.id]; setSkipped(sk); next(popup.p.id, sk); }} style={S.laterBtn}><Text style={S.link}>{t(STR.later)}</Text></Pressable>
              </>
            )}
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

function BigButton({ label, icon, color, onPress, disabled }: { label: string; icon: string; color: string; onPress: () => void; disabled?: boolean }) {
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
  safe: { flex: 1, backgroundColor: c.background },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 10, backgroundColor: c.primaryDeep },
  brand: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 },
  brandText: { color: c.white, fontSize: 19, fontFamily: 'BricolageGrotesque_700Bold' },
  langBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: c.amberTint, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
  langText: { color: c.primaryDeep, fontSize: 15, fontFamily: 'BricolageGrotesque_700Bold' },
  bell: { padding: 4 },
  body: { padding: 16, paddingBottom: 120, gap: 14 },
  hello: { fontSize: 22, color: c.text, fontFamily: 'BricolageGrotesque_700Bold', textAlign: rtl ? 'right' : 'left' },
  box: { borderWidth: 2, borderRadius: 18, padding: 14, gap: 10 },
  boxTitle: { fontSize: 17, color: c.text, fontFamily: 'BricolageGrotesque_700Bold', textAlign: rtl ? 'right' : 'left' },
  item: { backgroundColor: c.surface, borderRadius: 14, padding: 12, gap: 6 },
  itemMain: { fontSize: 16, color: c.text, fontFamily: 'BricolageGrotesque_700Bold', textAlign: rtl ? 'right' : 'left' },
  itemSub: { fontSize: 14, color: c.textMuted, fontFamily: 'BricolageGrotesque_400Regular', textAlign: rtl ? 'right' : 'left' },
  bold: { fontFamily: 'BricolageGrotesque_700Bold', color: c.text },
  row: { flexDirection: rtl ? 'row-reverse' : 'row', gap: 10, marginTop: 4 },
  tiles: { flexDirection: rtl ? 'row-reverse' : 'row', gap: 12 },
  tile: { flex: 1, borderRadius: 16, padding: 14, gap: 4 },
  tileLabel: { fontSize: 13.5, color: c.text, fontFamily: 'BricolageGrotesque_600SemiBold', textAlign: rtl ? 'right' : 'left' },
  tileValue: { fontSize: 24, fontFamily: 'BricolageGrotesque_700Bold', textAlign: rtl ? 'right' : 'left' },
  tileSub: { fontSize: 12.5, color: c.textMuted, fontFamily: 'BricolageGrotesque_400Regular', textAlign: rtl ? 'right' : 'left' },
  card: { backgroundColor: c.surface, borderRadius: 18, padding: 14, gap: 8, borderWidth: 1, borderColor: c.border },
  cardTitle: { fontSize: 17, color: c.text, fontFamily: 'BricolageGrotesque_700Bold', textAlign: rtl ? 'right' : 'left' },
  shopRow: { flexDirection: rtl ? 'row-reverse' : 'row', alignItems: 'center', gap: 10 },
  smallBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10 },
  wideBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 14, paddingVertical: 14, marginTop: 4 },
  smallBtnText: { color: c.white, fontSize: 15, fontFamily: 'BricolageGrotesque_700Bold' },
  link: { color: c.primary, fontSize: 15, fontFamily: 'BricolageGrotesque_700Bold' },
  saleRow: { flexDirection: rtl ? 'row-reverse' : 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderTopWidth: 1, borderTopColor: c.border },
  pill: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  pillText: { fontSize: 12.5, fontFamily: 'BricolageGrotesque_700Bold' },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center', padding: 20 },
  modal: { width: '100%', maxWidth: 380, backgroundColor: c.surface, borderRadius: 22, padding: 20, gap: 8 },
  modalTitle: { fontSize: 19, color: c.text, fontFamily: 'BricolageGrotesque_700Bold', textAlign: 'center' },
  modalShop: { fontSize: 15, color: c.textMuted, fontFamily: 'BricolageGrotesque_600SemiBold', textAlign: 'center' },
  modalBig: { fontSize: 34, color: c.greenText, fontFamily: 'BricolageGrotesque_700Bold', textAlign: 'center' },
  modalLine: { fontSize: 15, color: c.text, fontFamily: 'BricolageGrotesque_400Regular', textAlign: 'center' },
  modalButtons: { flexDirection: rtl ? 'row-reverse' : 'row', gap: 10, marginTop: 10 },
  laterBtn: { alignSelf: 'center', paddingVertical: 10 },
  reason: { borderWidth: 2, borderRadius: 14, paddingVertical: 14, alignItems: 'center' },
  reasonText: { fontSize: 16, fontFamily: 'BricolageGrotesque_700Bold' },
  err: { color: c.redText, fontSize: 14, textAlign: 'center' },
});
