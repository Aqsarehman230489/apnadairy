// The farmer rates their milk center: 1 to 5 stars and a short comment.
// The center sees it on the website (Farmers page) and other farmers see
// the stars when they choose a center. Sending again changes the rating.
import React, { useEffect, useState } from 'react';
import { Text, TextInput, TouchableOpacity, View } from 'react-native';
import { AppButton } from '@shared/components/common/AppButton';
import { useTheme } from '@shared/theme/ThemeContext';
import { useLanguage } from '@shared/i18n/LanguageContext';
import { getMyCenterRating, rateCenter } from '@farmer/services/linkingService';

const STR = {
  title: { en: 'Rate your manager', ur: 'اپنے مینیجر کو ریٹ کریں' },
  comment: { en: 'A few words (optional)', ur: 'چند الفاظ (اختیاری)' },
  save: { en: 'Save rating', ur: 'ریٹنگ محفوظ کریں' },
  saved: { en: 'Thank you. Your manager can see your rating.', ur: 'شکریہ۔ آپ کا مینیجر آپ کی ریٹنگ دیکھ سکتا ہے۔' },
};

export function RateCenter({ centerId }: { centerId: string }): React.JSX.Element {
  const { colors: c } = useTheme();
  const { t } = useLanguage();
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    getMyCenterRating(centerId)
      .then((r) => {
        if (alive && r) { setRating(r.rating); setComment(r.comment ?? ''); }
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [centerId]);

  const save = async () => {
    if (!rating || busy) return;
    setBusy(true);
    setMsg(null);
    try {
      await rateCenter(centerId, rating, comment);
      setMsg(t(STR.saved));
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'The rating was not saved. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View>
      <Text style={{ fontSize: 16, fontFamily: 'BricolageGrotesque_700Bold', color: c.text, marginBottom: 10 }}>{t(STR.title)}</Text>
      <View style={{ flexDirection: 'row', columnGap: 8 }}>
        {[1, 2, 3, 4, 5].map((n) => (
          <TouchableOpacity
            key={n}
            onPress={() => setRating(n)}
            accessibilityLabel={`Manager ${n} out of 5`}
            style={{
              width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center',
              backgroundColor: n <= rating ? c.accent : c.surfaceAlt, borderWidth: 1, borderColor: c.accent,
            }}
          >
            <Text style={{ fontSize: 20, color: n <= rating ? c.primaryDeep : c.textMuted }}>★</Text>
          </TouchableOpacity>
        ))}
      </View>
      <TextInput
        value={comment}
        onChangeText={setComment}
        placeholder={t(STR.comment)}
        placeholderTextColor={c.textMuted}
        maxLength={300}
        multiline
        style={{
          marginTop: 12, minHeight: 60, borderRadius: 12, borderWidth: 1, borderColor: c.sectionBorder,
          backgroundColor: c.surface, color: c.text, padding: 12, fontSize: 14, textAlignVertical: 'top',
        }}
      />
      {msg ? <Text style={{ fontSize: 13, color: c.textMuted, marginTop: 8 }}>{msg}</Text> : null}
      <View style={{ marginTop: 12 }}>
        <AppButton label={t(STR.save)} onPress={save} loading={busy} disabled={!rating} />
      </View>
    </View>
  );
}
