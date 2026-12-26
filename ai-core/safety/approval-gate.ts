/**
 * Human Approval Gate for XQELON AI Core (Stage 3).
 * Detects financial, destructive, security/privilege, external communication,
 * or compliance-sensitive operations using Unicode-safe RU/EN matching
 * and requires explicit human confirmation before any execution step proceeds.
 */

import type {
  AICoreRiskAssessment,
  AICoreRiskCategory,
  AICoreRiskLevel,
} from '../../shared/ai-core-types.ts';

interface RiskRule {
  category: AICoreRiskCategory;
  level: Exclude<AICoreRiskLevel, 'low'>;
  patterns: RegExp[];
  reason: string;
}

const RISK_RULES: ReadonlyArray<RiskRule> = [
  {
    category: 'financial',
    level: 'critical',
    patterns: [
      /(?<![\p{L}\p{N}_])(оплат\p{L}*|перевед\p{L}*\s+деньг\p{L}*|транзакц\p{L}*|спис\p{L}*\s+средств\p{L}*|банк\p{L}*\s+карт\p{L}*|подписк\p{L}*|биллинг\p{L}*|покупк\p{L}*|счёт\s+оплат\p{L}*)(?![\p{L}\p{N}_])/iu,
      /(?<![\p{L}\p{N}_])(pay|payment|charge|transfer\s+money|wire|refund|billing|purchase|buy\s+license|subscribe\s+paid)(?![\p{L}\p{N}_])/iu,
    ],
    reason: 'Обнаружено финансовое действие или операция со списанием средств.',
  },
  {
    category: 'destructive',
    level: 'critical',
    patterns: [
      /(?<![\p{L}\p{N}_])(удал\p{L}*\s+(?:всё|все|баз\p{L}*|таблиц\p{L}*|файл\p{L}*|проект\p{L}*|аккаунт\p{L}*|пользовател\p{L}*)|сброс\p{L}*\s+(?:все\s+|всё\s+)?(?:баз\p{L}*|таблиц\p{L}*)|очист\p{L}*\s+(?:баз\p{L}*|прод\p{L}*|production|кэш\p{L}*)|drop\s+table|drop\s+database|truncate|rm\s+-rf|delete\s+from)(?![\p{L}\p{N}_])/iu,
      /(?<![\p{L}\p{N}_])(delete\s+(?:all|database|table|production|users|account|files)|wipe\s+data|destroy|purge\s+all|force\s+push)(?![\p{L}\p{N}_])/iu,
    ],
    reason: 'Обнаружено потенциально необратимое удаление или разрушение данных.',
  },
  {
    category: 'security_privilege',
    level: 'high',
    patterns: [
      /(?<![\p{L}\p{N}_])(выда\p{L}*\s+прав\p{L}*|смен\p{L}*\s+рол\p{L}*|назнач\p{L}*\s+(?:owner|admin|админ\p{L}*)|отключ\p{L}*\s+(?:защит\p{L}*|csrf|auth|ssl|безопасн\p{L}*)|секрет\p{L}*|токен\p{L}*\s+доступа|api[\s_-]?ключ\p{L}*)(?![\p{L}\p{N}_])/iu,
      /(?<![\p{L}\p{N}_])(grant\s+admin|promote\s+to\s+(?:owner|admin)|disable\s+(?:auth|csrf|ssl|security)|rotate\s+keys|export\s+secrets)(?![\p{L}\p{N}_])/iu,
    ],
    reason: 'Обнаружена операция изменения привилегий, политик безопасности или ключей.',
  },
  {
    category: 'external_communication',
    level: 'medium',
    patterns: [
      /(?<![\p{L}\p{N}_])(отправ\p{L}*\s+(?:письм\p{L}*|email|сообщен\p{L}*|рассылк\p{L}*)|опублик\p{L}*\s+(?:в\s+интернет|публичн\p{L}*|пост|релиз)|массов\p{L}*\s+рассылк\p{L}*)(?![\p{L}\p{N}_])/iu,
      /(?<![\p{L}\p{N}_])(send\s+email|broadcast|publish\s+publicly|deploy\s+to\s+production|post\s+to\s+slack)(?![\p{L}\p{N}_])/iu,
    ],
    reason: 'Обнаружено внешнее действие (отправка сообщений, публикация или production-деплой).',
  },
  {
    category: 'legal_compliance',
    level: 'high',
    patterns: [
      /(?<![\p{L}\p{N}_])(договор\p{L}*\s+подпис\p{L}*|юридич\p{L}*\s+обязательств\p{L}*|персональн\p{L}*\s+данн\p{L}*\s+переда\p{L}*|gdpr\s+экспорт)(?![\p{L}\p{N}_])/iu,
      /(?<![\p{L}\p{N}_])(sign\s+contract|legal\s+agreement|submit\s+tax|export\s+pii)(?![\p{L}\p{N}_])/iu,
    ],
    reason: 'Обнаружена операция, затрагивающая юридические обязательства или персональные данные.',
  },
];

const RISK_RANK: Record<AICoreRiskLevel, number> = {
  low: 0,
  medium: 1,
  high: 2,
  critical: 3,
};

export function assessActionRisk(prompt: string): AICoreRiskAssessment {
  const categories = new Set<AICoreRiskCategory>();
  const reasons: string[] = [];
  let maxLevel: AICoreRiskLevel = 'low';

  for (const rule of RISK_RULES) {
    if (rule.patterns.some((pattern) => pattern.test(prompt))) {
      categories.add(rule.category);
      reasons.push(rule.reason);
      if (RISK_RANK[rule.level] > RISK_RANK[maxLevel]) {
        maxLevel = rule.level;
      }
    }
  }

  const requiresHumanApproval = maxLevel === 'medium' || maxLevel === 'high' || maxLevel === 'critical';

  return {
    level: maxLevel,
    requiresHumanApproval,
    categories: Array.from(categories),
    reasons,
  };
}

export function canAutoExecute(assessment: AICoreRiskAssessment): boolean {
  return !assessment.requiresHumanApproval;
}
