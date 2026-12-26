/**
 * Memory Consolidation Engine for XQELON AI (Stage 6).
 * Detects exact/near duplicates, polarity or numeric contradictions, and expired entries.
 * Never silently overwrites contradicting memories without explicit justification.
 */

import type { MemoryEntryDTO } from '../../shared/memory-types.ts';
import { computeContentHash, extractKeywords } from './privacy-guard.ts';

const NEGATION_PATTERN =
  /(?<![\p{L}\p{N}_])(не\s+(?:использу|поддержива|рекоменд|люблю|хочу|следует|нужно|предпочита|работа)|запрещ|нельзя|отключ|отказал|cannot|disabled|forbidden|never|not\s+(?:using|supported|recommended|preferred)|false|нет)(?=[\p{L}\p{N}_]|$)/iu;

const AFFIRMATIVE_PATTERN =
  /(?<![\p{L}\p{N}_])(использу|поддержива|рекоменд|люблю|хочу|следует|нужно|предпочита|работа|включ|разреш|always|prefer|using|supported|recommended|enabled|true|да)(?=[\p{L}\p{N}_]|$)/iu;

export interface ConsolidationDuplicateCandidate {
  keepEntryId: string;
  duplicateEntryId: string;
  reason: string;
}

export interface ConsolidationContradictionCandidate {
  entryAId: string;
  entryBId: string;
  projectId: string | null;
  topic: string;
  reason: string;
}

export interface ConsolidationAnalysis {
  duplicates: ConsolidationDuplicateCandidate[];
  contradictions: ConsolidationContradictionCandidate[];
  expiredEntryIds: string[];
}

function detectPolarity(text: string): 'positive' | 'negative' | 'neutral' {
  const hasNeg = NEGATION_PATTERN.test(text);
  const hasPos = AFFIRMATIVE_PATTERN.test(text);
  if (hasNeg) return 'negative';
  if (hasPos) return 'positive';
  return 'neutral';
}

function extractNumbers(text: string): string[] {
  return text.match(/\b\d+(?:[.,]\d+)?%?\b/g) ?? [];
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let common = 0;
  for (const token of a) {
    if (b.has(token)) common += 1;
  }
  return common / (a.size + b.size - common);
}

export function analyzeMemoryConsolidation(params: {
  entries: ReadonlyArray<MemoryEntryDTO>;
  now?: Date;
}): ConsolidationAnalysis {
  const nowMs = (params.now ?? new Date()).getTime();
  const expiredEntryIds: string[] = [];
  const duplicates: ConsolidationDuplicateCandidate[] = [];
  const contradictions: ConsolidationContradictionCandidate[] = [];

  const activeEntries: MemoryEntryDTO[] = [];
  for (const entry of params.entries) {
    if (entry.status !== 'active' && entry.status !== 'contradicted') continue;
    if (entry.expiresAt && new Date(entry.expiresAt).getTime() <= nowMs) {
      expiredEntryIds.push(entry.id);
      continue;
    }
    activeEntries.push(entry);
  }

  // Sort oldest first so duplicates keep newer confirmation or canonical oldest entry consistently
  const sorted = [...activeEntries].sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
  );

  const hashByEntry = new Map<string, string>();
  const keywordsByEntry = new Map<string, Set<string>>();
  for (const entry of sorted) {
    hashByEntry.set(entry.id, computeContentHash(entry.content));
    const kw = entry.keywords.length > 0 ? entry.keywords : extractKeywords(entry.content);
    keywordsByEntry.set(entry.id, new Set(kw));
  }

  const flaggedDuplicates = new Set<string>();
  const seenContradictionPairs = new Set<string>();

  for (let i = 0; i < sorted.length; i += 1) {
    for (let j = i + 1; j < sorted.length; j += 1) {
      const a = sorted[i];
      const b = sorted[j];
      if (a.userId !== b.userId) continue;
      if (a.projectId !== b.projectId) continue;
      if (flaggedDuplicates.has(a.id) || flaggedDuplicates.has(b.id)) continue;

      const hashA = hashByEntry.get(a.id)!;
      const hashB = hashByEntry.get(b.id)!;
      const kwA = keywordsByEntry.get(a.id)!;
      const kwB = keywordsByEntry.get(b.id)!;
      const sim = jaccard(kwA, kwB);

      // 1. Exact duplicate or near-identical text with same polarity
      if (hashA === hashB) {
        flaggedDuplicates.add(b.id);
        duplicates.push({
          keepEntryId: a.id,
          duplicateEntryId: b.id,
          reason: 'Точное совпадение нормализованного содержимого записи.',
        });
        continue;
      }

      const polA = detectPolarity(a.content);
      const polB = detectPolarity(b.content);
      const numsA = extractNumbers(a.content);
      const numsB = extractNumbers(b.content);

      const sameKey = a.memoryKey.trim().toLowerCase() === b.memoryKey.trim().toLowerCase();
      const oppositePolarity =
        (polA === 'positive' && polB === 'negative') ||
        (polA === 'negative' && polB === 'positive');
      const numericConflict =
        (sameKey || sim >= 0.45) &&
        numsA.length > 0 &&
        numsB.length > 0 &&
        numsA[0] !== numsB[0];

      // 2. Contradiction check BEFORE near-duplicate merge (never overwrite silently!)
      if (sameKey || sim >= 0.35) {
        if (oppositePolarity || numericConflict) {
          const pairKey = [a.id, b.id].sort().join('|');
          if (!seenContradictionPairs.has(pairKey)) {
            seenContradictionPairs.add(pairKey);
            const shared = Array.from(kwA).filter((t) => kwB.has(t));
            const topic = sameKey ? a.memoryKey : shared.slice(0, 4).join(', ') || a.memoryKey;
            contradictions.push({
              entryAId: a.id,
              entryBId: b.id,
              projectId: a.projectId,
              topic,
              reason: numericConflict
                ? `Разные числовые значения для «${topic}» (${numsA[0]} vs ${numsB[0]}). Требуется выбор пользователя.`
                : `Противоположные утверждения для «${topic}». Записи не перезаписаны автоматически.`,
            });
          }
          continue;
        }
      }

      // 3. Same key + same polarity + different wording -> flag as potential contradiction / update ONLY if very similar -> merge
      if (sim >= 0.82 && polA === polB) {
        flaggedDuplicates.add(b.id);
        duplicates.push({
          keepEntryId: a.id,
          duplicateEntryId: b.id,
          reason: `Высокое лексическое совпадение (${Math.round(sim * 100)}%) без противоречий.`,
        });
      }
    }
  }

  return {
    duplicates,
    contradictions,
    expiredEntryIds,
  };
}
