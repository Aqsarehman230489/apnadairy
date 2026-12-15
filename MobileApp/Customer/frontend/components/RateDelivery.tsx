// Rating after an order is delivered: stars for the shop (with a short
// comment) and stars for the rider when a rider brought it. The shop's
// rating shows on its page on the website and in the app; the rider's
// rating shows on the rider's profile. Each can be given once.
import { showPopup } from '@shared/components/common/Popup';
import React, { useEffect, useState } from 'react';
import { Text, TextInput, TouchableOpacity, View } from 'react-native';
import { getRatingState, rateOrder } from '@customer/services/orderService';
import { AppButton } from '@shared/components/common/AppButton';
import { useTheme } from '@shared/theme/ThemeContext';
import { useLanguage } from '@shared/i18n/LanguageContext';
import { friendlyErrorMessage } from '@shared/components/common/ErrorPopup';

const STR = {
  shopQuestion: { en: 'How was the milk and the shop?', ur: 'دودھ اور دکان کیسی رہی؟' },
  riderQuestion: { en: 'How was the rider?', ur: 'رائیڈر کیسا رہا؟' },
  comment: { en: 'A few words for the shop (optional)', ur: 'دکان کے لیے چند الفاظ (اختیاری)' },
  thanks: { en: 'Thanks for your rating.', ur: 'آپ کی رائے کا شکریہ۔' },
  submit: { en: 'Submit rating', ur: 'رائے بھیجیں' },
  submitting: { en: 'Submitting…', ur: 'بھیجا جا رہا ہے…' },
  failed: { en: 'Rating failed', ur: 'رائے بھیجنے میں ناکامی' },
  tryAgain: { en: 'Please try again.', ur: 'براہ کرم دوبارہ کوشش کریں۔' },
};

function Stars({ value, onChange, label }: { value: number; onChange: (n: number) => void; label: string }) {
  const { colors: c } = useTheme();
  return (
    <View style={{ flexDirection: 'row', columnGap: 8 }}>
      {[1, 2, 3, 4, 5].map((n) => (
        <TouchableOpacity
          key={n}
          onPress={() => onChange(n)}
          accessibilityLabel={`${label} ${n} out of 5`}
          style={{
            width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center',
            backgroundColor: n <= value ? c.accent : c.surfaceAlt,
            borderWidth: 1, borderColor: c.accent,
          }}
        >
          <Text style={{ fontSize: 20, color: n <= value ? c.primaryDeep : c.textMuted }}>★</Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}

export function RateDelivery({ orderId }: { orderId: string }): React.JSX.Element | null {
  const { colors: c } = useTheme();
  const { t } = useLanguage();
  const [state, setState] = useState<{ shopRated: boolean; riderRated: boolean; hasRider: boolean } | null>(null);
  const [shop, setShop] = useState(0);
  const [rider, setRider] = useState(0);
  const [comment, setComment] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    let alive = true;
    getRatingState(orderId)
      .then((s) => alive && setState(s))
      .catch(() => alive && setState({ shopRated: false, riderRated: true, hasRider: false }));
    return () => {
      alive = false;
    };
  }, [orderId]);

  if (!state) return null;
  const askShop = !state.shopRated;
  const askRider = state.hasRider && !state.riderRated;
  if (!askShop && !askRider) return <Text style={{ fontSize: 15, color: c.text }}>{t(STR.thanks)}</Text>;

  const submit = async () => {
    if (sending || (askShop && !shop) || (!askShop && !rider)) return;
    setSending(true);
    try {
      await rateOrder(orderId, askShop ? shop : 0, comment, askRider && rider ? rider : undefined);
      setState({ ...state, shopRated: state.shopRated || !!shop, riderRated: state.riderRated || !!rider });
    } catch (e) {
      showPopup(t(STR.failed), friendlyErrorMessage(e, t(STR.tryAgain)));
    } finally {
      setSending(false);
    }
  };

  return (
    <View>
      {askShop ? (
        <>
          <Text style={{ fontSize: 15, color: c.text, marginBottom: 12 }}>{t(STR.shopQuestion)}</Text>
          <Stars value={shop} onChange={setShop} label="Shop" />
          <TextInput
            value={comment}
            onChangeText={setComment}
            placeholder={t(STR.comment)}
            placeholderTextColor={c.textMuted}
            maxLength={300}
            multiline
            style={{
              marginTop: 12, minHeight: 64, borderRadius: 12, borderWidth: 1, borderColor: c.sectionBorder,
              backgroundColor: c.surface, color: c.text, padding: 12, fontSize: 14, textAlignVertical: 'top',
            }}
          />
        </>
      ) : null}
      {askRider ? (
        <>
          <Text style={{ fontSize: 15, color: c.text, marginTop: askShop ? 18 : 0, marginBottom: 12 }}>{t(STR.riderQuestion)}</Text>
          <Stars value={rider} onChange={setRider} label="Rider" />
        </>
      ) : null}
      <View style={{ marginTop: 16 }}>
        <AppButton
          label={sending ? t(STR.submitting) : t(STR.submit)}
          variant="red"
          onPress={submit}
          loading={sending}
          disabled={askShop ? shop === 0 : rider === 0}
        />
      </View>
    </View>
  );
}
