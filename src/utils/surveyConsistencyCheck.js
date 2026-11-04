/**
 * Anket Tutarlılık Kontrol Motoru - Faz 1 (Kural Tabanlı)
 *
 * Kurallar JSON formatında survey_consistency_rules tablosundan gelir.
 * Her kural şu yapıdadır:
 * {
 *   "if": { "validation_key": "marital_status", "equals": "bekar" },
 *   "then_invalid_if": { "validation_key": "children_count", "greater_than": 0 }
 * }
 *
 * Dönen değer: { score: 0-100, flags: [] }
 */

/**
 * Tüm anket cevaplarını validation_key → değer haritasına çevirir.
 */
function buildAnswerMap(answers, questions) {
  const map = {};
  const keyMap = {};

  // question_id → validation_key eşlemesi
  questions.forEach(q => {
    if (q.validation_key) keyMap[q.id] = q.validation_key;
  });

  answers.forEach(a => {
    const key = keyMap[a.question_id];
    if (key) {
      // Sayısal değerleri dönüştür
      const val = a.answer_value;
      map[key] = isNaN(val) ? val : Number(val);
    }
  });

  return map;
}

/**
 * Tek bir koşulu değerlendirir.
 */
function evaluateCondition(answerMap, condition) {
  const val = answerMap[condition.validation_key];
  if (val === undefined) return false;

  if ('equals'       in condition) return val == condition.equals;
  if ('not_equals'   in condition) return val != condition.not_equals;
  if ('greater_than' in condition) return Number(val) > Number(condition.greater_than);
  if ('less_than'    in condition) return Number(val) < Number(condition.less_than);
  if ('in'           in condition) return condition.in.includes(val);
  if ('not_in'       in condition) return !condition.not_in.includes(val);

  return false;
}

/**
 * Açık uçlu cevap kalite kontrolü.
 * Anlamsız/çok kısa/tekrarlı cevaplar için bayrak üretir.
 */
function checkTextQuality(answers) {
  const flags = [];
  const textAnswers = answers.filter(a => a.answer_text && a.answer_text.trim().length > 0);

  textAnswers.forEach(a => {
    const text = a.answer_text.trim();

    // Çok kısa cevap (3 karakterden az)
    if (text.length < 3) {
      flags.push({
        flag_type: 'short_text_answer',
        severity:  'low',
        message:   `Soru ${a.question_id}: çok kısa metin cevabı (${text.length} karakter).`,
      });
    }

    // Anlamsız tekrar (aynı harf/karakter dizisi)
    if (/^(.)\1{3,}$/.test(text)) {
      flags.push({
        flag_type: 'repetitive_text_answer',
        severity:  'medium',
        message:   `Soru ${a.question_id}: tekrarlı anlamsız cevap.`,
      });
    }
  });

  return flags;
}

/**
 * Tüm şıklarda aynı cevap seçilmiş mi kontrolü.
 * (Likert skalası veya çoktan seçmeli sorular için)
 */
function checkSameAnswerPattern(answers) {
  const values = answers
    .filter(a => a.answer_value !== null && a.answer_value !== undefined && a.answer_text === null)
    .map(a => a.answer_value);

  if (values.length < 5) return [];

  const uniqueValues = new Set(values);
  if (uniqueValues.size === 1) {
    return [{
      flag_type: 'all_same_answers',
      severity:  'medium',
      message:   `Tüm cevaplar aynı değer (${values[0]}) seçilmiş.`,
    }];
  }

  return [];
}

/**
 * Ana tutarlılık kontrolü fonksiyonu.
 *
 * @param {Object} params
 * @param {Array}  params.answers        - [{ question_id, answer_value, answer_text }]
 * @param {Array}  params.rules          - survey_consistency_rules kayıtları
 * @param {Array}  params.questions      - [{ id, validation_key }]
 * @param {number} params.time_spent_sec - Anketi doldurmak için harcanan süre
 */
function runConsistencyCheck({ answers, rules, questions, time_spent_sec }) {
  const flags = [];
  let penaltyPoints = 0;

  const answerMap = buildAnswerMap(answers, questions);

  // 1. Kural tabanlı kontrol
  rules.forEach(rule => {
    try {
      const cond = rule.condition_json;
      if (!cond?.if || !cond?.then_invalid_if) return;

      const ifMet      = evaluateCondition(answerMap, cond.if);
      const thenInvalid = evaluateCondition(answerMap, cond.then_invalid_if);

      if (ifMet && thenInvalid) {
        const severity = rule.severity || 'medium';
        const penalty  = severity === 'high' ? 30 : severity === 'medium' ? 15 : 5;

        flags.push({
          flag_type: rule.rule_name || 'rule_violation',
          severity,
          message:   rule.message || 'Tutarsız cevap tespit edildi.',
        });

        penaltyPoints += penalty;
      }
    } catch (_e) {
      // Hatalı kural formatlarını sessizce atla
    }
  });

  // 2. Hızlı tamamlama kontrolü
  if (time_spent_sec !== undefined && time_spent_sec !== null) {
    const questionCount = answers.length;
    const secondsPerQuestion = questionCount > 0 ? time_spent_sec / questionCount : 0;

    if (secondsPerQuestion < 3 && questionCount > 3) {
      flags.push({
        flag_type: 'fast_completion',
        severity:  'medium',
        message:   `Anket çok hızlı tamamlandı: soru başına ${secondsPerQuestion.toFixed(1)} saniye.`,
      });
      penaltyPoints += 20;
    }
  }

  // 3. Aynı cevap tekrar kontrolü
  const sameAnswerFlags = checkSameAnswerPattern(answers);
  flags.push(...sameAnswerFlags);
  penaltyPoints += sameAnswerFlags.length * 10;

  // 4. Metin kalite kontrolü
  const textFlags = checkTextQuality(answers);
  flags.push(...textFlags);
  penaltyPoints += textFlags.filter(f => f.severity === 'medium').length * 10;
  penaltyPoints += textFlags.filter(f => f.severity === 'low').length * 5;

  // Skor hesapla (0-100 arası)
  const score = Math.max(0, Math.min(100, 100 - penaltyPoints));

  return { score, flags };
}

module.exports = { runConsistencyCheck };
