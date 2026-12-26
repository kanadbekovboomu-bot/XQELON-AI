/**
 * Deterministic Keyword & Recency Memory Retrieval Engine (Stage 6).
 *
 * HONESTY INVARIANT:
 * This engine performs keyword/lexical matching, recency decay, confirmation bonus,
 * and confidence weighting. It does NOT use vector embeddings or paid search APIs.
 */

import type {
  MemoryCategory,
  MemoryEntryDTO,
  MemoryScope,
  MemorySearchResponseDTO,
  MemorySearchResultDTO,
} from '../../shared/memory-types.ts';
import { extractKeywords } from './privacy-guard.ts';

const HONEST_SEARCH_NOTICE =
  'Поиск выполняется детерминированно по ключевым словам, лексическому совпадению, дате подтверждения и свежести (vectorSearchUsed=false, без embeddings и платных API).';

function isExpired(entry: MemoryEntryDTO, nowMs: number): boolean {
  if (entry.status === 'expired') return true;
  if (!entry.expiresAt) return false;
  return new Date(entry.expiresAt).getTime() <= nowMs;
}

export function searchMemoryEntries(params: {
  userId: string;
  memoryEnabled: boolean;
  entries: ReadonlyArray<MemoryEntryDTO>;
  queryText: string;
  scopes?: MemoryScope[];
  categories?: MemoryCategory[];
  projectId?: string | null;
  includeExpired?: boolean;
  limit?: number;
  now?: Date;
}): MemorySearchResponseDTO {
  if (!params.memoryEnabled) {
    return {
      memoryEnabled: false,
      vectorSearchUsed: false,
      searchMode: 'keyword_and_recency',
      honestNotice: 'Память пользователя отключена. Долгосрочный поиск не выполняется.',
      results: [],
    };
  }

  const nowMs = (params.now ?? new Date()).getTime();
  const limit = Math.max(1, Math.min(50, Math.floor(params.limit ?? 15)));
  const rawQuery = params.queryText.trim().toLowerCase();
  const queryKeywords = extractKeywords(params.queryText, 16);

  const scopeFilter = params.scopes && params.scopes.length > 0 ? new Set(params.scopes) : null;
  const catFilter = params.categories && params.categories.length > 0 ? new Set(params.categories) : null;

  const results: MemorySearchResultDTO[] = [];

  for (const entry of params.entries) {
    // Defense-in-depth strict user isolation
    if (entry.userId !== params.userId) continue;
    if (entry.status === 'archived' || entry.status === 'superseded') continue;
    if (!params.includeExpired && isExpired(entry, nowMs)) continue;
    if (scopeFilter && !scopeFilter.has(entry.scope)) continue;
    if (catFilter && !catFilter.has(entry.category)) continue;
    if (params.projectId !== undefined && params.projectId !== null && entry.projectId !== params.projectId) {
      continue;
    }

    const haystack = `${entry.memoryKey} ${entry.content}`.toLowerCase();
    const entryKeywords = new Set(entry.keywords.length > 0 ? entry.keywords : extractKeywords(haystack));
    const matchedKeywords: string[] = [];

    let keywordHits = 0;
    for (const qk of queryKeywords) {
      if (entryKeywords.has(qk)) {
        keywordHits += 1;
        matchedKeywords.push(qk);
      } else if (haystack.includes(qk)) {
        keywordHits += 0.7;
        matchedKeywords.push(qk);
      } else if (qk.length >= 4) {
        const stem = qk.slice(0, Math.max(4, qk.length - 2));
        if (haystack.includes(stem)) {
          keywordHits += 0.45;
          matchedKeywords.push(qk);
        }
      }
    }

    const exactPhraseBonus = rawQuery.length >= 3 && haystack.includes(rawQuery) ? 0.35 : 0;
    const keyMatchBonus =
      rawQuery.length >= 2 && entry.memoryKey.toLowerCase().includes(rawQuery) ? 0.2 : 0;

    // Require a real match when query is provided
    if (rawQuery.length > 0 && keywordHits === 0 && exactPhraseBonus === 0 && keyMatchBonus === 0) {
      continue;
    }

    const baseKeywordScore =
      queryKeywords.length > 0
        ? Math.min(1, keywordHits / queryKeywords.length + exactPhraseBonus + keyMatchBonus)
        : 0.5;

    // Recency decay based on lastConfirmedAt / updatedAt (half-life ~30 days)
    const refTime = new Date(entry.lastConfirmedAt || entry.updatedAt).getTime();
    const ageDays = Math.max(0, (nowMs - refTime) / (1000 * 60 * 60 * 24));
    const recencyScore = Number(Math.exp(-ageDays / 30).toFixed(3));
    const confidenceFactor = Math.max(0.2, Math.min(1, entry.confidence));
    const statusPenalty = entry.status === 'contradicted' ? 0.85 : 1;

    const relevanceScore = Number(
      Math.min(
        1,
        (baseKeywordScore * 0.65 + recencyScore * 0.2 + confidenceFactor * 0.15) * statusPenalty,
      ).toFixed(3),
    );

    const reasons: string[] = [];
    if (matchedKeywords.length > 0) {
      reasons.push(`совпали ключевые слова: ${matchedKeywords.slice(0, 5).join(', ')}`);
    }
    if (exactPhraseBonus > 0) reasons.push('точное совпадение фразы');
    if (entry.status === 'contradicted') reasons.push('требует проверки (есть противоречие)');
    reasons.push(`свежесть: ${Math.round(recencyScore * 100)}%`);

    results.push({
      entry,
      relevanceScore,
      keywordScore: Number(baseKeywordScore.toFixed(3)),
      recencyScore,
      matchedKeywords,
      matchReason: reasons.join('; '),
    });
  }

  results.sort((a, b) => b.relevanceScore - a.relevanceScore);

  return {
    memoryEnabled: true,
    vectorSearchUsed: false,
    searchMode: 'keyword_and_recency',
    honestNotice: HONEST_SEARCH_NOTICE,
    results: results.slice(0, limit),
  };
}
