import { useCallback, useEffect, useState } from 'react';
import { logger } from '@/lib/logger/client';
import { apiGet } from '@/lib/api';

/**
 * "Load more" paging for the history pages: loads the first page on mount, `loadMore` appends the next one, and
 * `hasMore` turns false once a page comes back short. `url(limit, offset)` builds the request URL; `select` picks the
 * rows out of a wrapped response (`{ series: [...] }`), default the body itself.
 */
export function usePagedList<T>(
  url: (limit: number, offset: number) => string,
  pageSize = 12,
  select: (body: unknown) => T[] = (body) => (body as T[]) ?? [],
): {
  items: T[];
  loading: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  loadMore: () => Promise<void>;
} {
  const [items, setItems] = useState<T[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [page, setPage] = useState(0);

  useEffect(() => {
    let cancelled = false;
    apiGet<unknown>(url(pageSize, 0))
      .then((body) => {
        if (cancelled) return;
        const data = select(body);
        setItems(data);
        setHasMore(data.length >= pageSize);
        setPage(0);
      })
      .catch((error) => logger.error('Error loading history:', error))
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
    // The URL builder is a stable description of the list; only the page size restarts the load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageSize]);

  const loadMore = useCallback(async () => {
    const nextPage = page + 1;
    setLoadingMore(true);
    try {
      const data = select(await apiGet<unknown>(url(pageSize, nextPage * pageSize)));
      setItems((prev) => [...prev, ...data]);
      setHasMore(data.length >= pageSize);
      setPage(nextPage);
    } catch (error) {
      logger.error('Error loading more history:', error);
    } finally {
      setLoadingMore(false);
    }
  }, [page, pageSize, url, select]);

  return { items, loading, loadingMore, hasMore, loadMore };
}
