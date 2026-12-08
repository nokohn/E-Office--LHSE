import type {
  AnalyticsPeriod,
  AnalyticsSummary,
  Department,
  DocumentRecord,
  DocumentStatus,
  DocumentType,
  Priority,
} from '../src/types/index.ts';

function getPeriodBounds(
  period: AnalyticsPeriod,
  customStart?: string,
  customEnd?: string,
  now = new Date()
): { start: Date; end: Date; prevStart: Date; prevEnd: Date } {
  const end = customEnd ? new Date(customEnd + 'T23:59:59.999Z') : new Date(now);
  let start = new Date(end);

  if (period === 'daily') {
    start = new Date(end);
    start.setUTCHours(0, 0, 0, 0);
  } else if (period === 'weekly') {
    start = new Date(end.getTime() - 7 * 86400_000);
  } else if (period === 'monthly') {
    start = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), 1));
  } else if (period === 'yearly') {
    start = new Date(Date.UTC(end.getUTCFullYear(), 0, 1));
  } else if (period === 'custom' && customStart) {
    start = new Date(customStart + 'T00:00:00.000Z');
  }

  const duration = Math.max(86400_000, end.getTime() - start.getTime());
  const prevEnd = new Date(start.getTime() - 1);
  const prevStart = new Date(prevEnd.getTime() - duration);
  return { start, end, prevStart, prevEnd };
}

const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function computeAnalyticsSummary(
  scopedDocs: DocumentRecord[],
  departments: Department[],
  options: {
    period?: AnalyticsPeriod;
    customStart?: string;
    customEnd?: string;
    type?: DocumentType | '';
    status?: DocumentStatus | '';
    priority?: Priority | '';
    category?: string;
    departmentId?: string;
    officeId?: string;
    now?: Date;
  } = {}
): AnalyticsSummary {
  const now = options.now ?? new Date();
  const period = options.period ?? 'yearly';
  const { start, end, prevStart, prevEnd } = getPeriodBounds(
    period,
    options.customStart,
    options.customEnd,
    now
  );

  const activeDocs = scopedDocs.filter((d) => !d.softDeleted);

  const matchesDimension = (d: DocumentRecord) => {
    if (options.type && d.type !== options.type) return false;
    if (options.status && d.status !== options.status) return false;
    if (options.priority && d.priority !== options.priority) return false;
    if (options.category && d.category !== options.category) return false;
    if (options.departmentId && d.departmentId !== options.departmentId) return false;
    if (options.officeId && d.officeId !== options.officeId) return false;
    return true;
  };

  const dimensionDocs = activeDocs.filter(matchesDimension);

  const currentDocs = dimensionDocs.filter((d) => {
    const t = new Date(d.registrationDate || d.createdAt).getTime();
    return t >= start.getTime() && t <= end.getTime();
  });

  const previousDocs = dimensionDocs.filter((d) => {
    const t = new Date(d.registrationDate || d.createdAt).getTime();
    return t >= prevStart.getTime() && t <= prevEnd.getTime();
  });

  const isInProgress = (s: DocumentStatus) => s === 'submitted' || s === 'in_review' || s === 'approved';
  const isPending = (s: DocumentStatus) => s === 'draft' || s === 'returned' || s === 'submitted' || s === 'in_review';
  const isCompleted = (s: DocumentStatus) => s === 'completed' || s === 'archived';

  const nowMs = now.getTime();
  const isOverdue = (d: DocumentRecord) =>
    !isCompleted(d.status) && d.status !== 'rejected' && new Date(d.dueDate).getTime() < nowMs;

  const total = currentDocs.length;
  const previousTotal = previousDocs.length;
  const inProgress = currentDocs.filter((d) => isInProgress(d.status)).length;
  const pending = currentDocs.filter((d) => isPending(d.status)).length;
  const overdue = currentDocs.filter(isOverdue).length;
  const completed = currentDocs.filter((d) => isCompleted(d.status)).length;
  const archived = currentDocs.filter((d) => d.status === 'archived').length;

  // Average processing time (hours from createdAt to updatedAt for completed/approved docs)
  const finishedDocs = currentDocs.filter((d) => isCompleted(d.status) || d.status === 'approved');
  const avgProcessingHours =
    finishedDocs.length > 0
      ? Math.round(
          (finishedDocs.reduce((acc, d) => {
            const diff = Math.max(
              3600_000,
              new Date(d.updatedAt).getTime() - new Date(d.createdAt).getTime()
            );
            return acc + diff / 3600_000;
          }, 0) /
            finishedDocs.length) *
            10
        ) / 10
      : 0;

  const byType: AnalyticsSummary['byType'] = (['IN', 'OUT', 'INT'] as DocumentType[]).map((type) => ({
    type,
    count: currentDocs.filter((d) => d.type === type).length,
  }));

  const statuses: DocumentStatus[] = [
    'draft',
    'submitted',
    'in_review',
    'approved',
    'returned',
    'rejected',
    'completed',
    'archived',
  ];
  const byStatus: AnalyticsSummary['byStatus'] = statuses.map((status) => ({
    status,
    count: currentDocs.filter((d) => d.status === status).length,
  }));

  const byPriority: AnalyticsSummary['byPriority'] = (['normal', 'urgent', 'very_urgent'] as Priority[]).map(
    (priority) => ({
      priority,
      count: currentDocs.filter((d) => d.priority === priority).length,
    })
  );

  const catMap = new Map<string, number>();
  for (const d of currentDocs) {
    catMap.set(d.category, (catMap.get(d.category) ?? 0) + 1);
  }
  const byCategory = Array.from(catMap.entries())
    .map(([category, count]) => ({ category, count }))
    .sort((a, b) => b.count - a.count);

  const byDepartment = departments.map((dept) => {
    const deptDocs = currentDocs.filter((d) => d.departmentId === dept.id);
    return {
      departmentId: dept.id,
      code: dept.code,
      nameEn: dept.nameEn,
      nameLo: dept.nameLo,
      officeId: dept.officeId,
      total: deptDocs.length,
      inProgress: deptDocs.filter((d) => isInProgress(d.status)).length,
      pending: deptDocs.filter((d) => isPending(d.status)).length,
      completed: deptDocs.filter((d) => isCompleted(d.status)).length,
      overdue: deptDocs.filter(isOverdue).length,
    };
  });

  const targetYear = end.getUTCFullYear();
  const monthlyTrend = MONTH_LABELS.map((month, idx) => {
    const monthDocs = dimensionDocs.filter((d) => {
      const dt = new Date(d.registrationDate || d.createdAt);
      return dt.getUTCFullYear() === targetYear && dt.getUTCMonth() === idx;
    });
    const prevMonthDocs = dimensionDocs.filter((d) => {
      const dt = new Date(d.registrationDate || d.createdAt);
      return dt.getUTCFullYear() === targetYear - 1 && dt.getUTCMonth() === idx;
    });
    return {
      month,
      monthIndex: idx,
      incoming: monthDocs.filter((d) => d.type === 'IN').length,
      outgoing: monthDocs.filter((d) => d.type === 'OUT').length,
      internal: monthDocs.filter((d) => d.type === 'INT').length,
      previousTotal: prevMonthDocs.length,
    };
  });

  // Heatmap (last 42 days)
  const heatmapMap = new Map<string, number>();
  for (let i = 41; i >= 0; i--) {
    const day = new Date(now.getTime() - i * 86400_000).toISOString().slice(0, 10);
    heatmapMap.set(day, 0);
  }
  for (const d of dimensionDocs) {
    const key = (d.registrationDate || d.createdAt).slice(0, 10);
    if (heatmapMap.has(key)) {
      heatmapMap.set(key, (heatmapMap.get(key) ?? 0) + 1);
    }
  }
  const heatmap = Array.from(heatmapMap.entries()).map(([date, count]) => ({ date, count }));

  const partyMap = new Map<string, number>();
  for (const d of currentDocs) {
    const party = d.type === 'IN' ? d.senderEn : d.receiverEn;
    if (party) partyMap.set(party, (partyMap.get(party) ?? 0) + 1);
  }
  const topParties = Array.from(partyMap.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 6);

  const funnelStages: DocumentStatus[] = ['draft', 'submitted', 'in_review', 'approved', 'completed', 'archived'];
  const funnel = funnelStages.map((stage) => ({
    stage,
    count: currentDocs.filter((d) => d.status === stage).length,
  }));

  return {
    period,
    total,
    previousTotal,
    inProgress,
    pending,
    overdue,
    completed,
    archived,
    avgProcessingHours,
    byType,
    byStatus,
    byPriority,
    byCategory,
    byDepartment,
    monthlyTrend,
    heatmap,
    topParties,
    funnel,
  };
}
