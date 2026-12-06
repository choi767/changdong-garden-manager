import type { AppData, Bed, ManagementGroupBedMembership, PreparationWorkLog } from "../entities/models";
import { getActiveGroupForBed } from "./groupRules";

export type PreparationWorkTarget = { bedIds: string[] } | { membershipIds: string[]; groupId: string };

const gardenDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" });

export function preparationDate(timestamp = new Date()): string {
  return gardenDate.format(timestamp);
}

export function canRecordPreparation(data: AppData, bed: Bed): boolean {
  return bed.isActive && bed.status === "PREPARING" && !getActiveGroupForBed(data, bed.id);
}

function releaseDate(data: AppData, bedId: string, before?: ManagementGroupBedMembership): string | null {
  const previous = data.memberships.filter((item) => item.bedId === bedId && item.removedAt && item.id !== before?.id
      && (!before || (item.addedAt <= before.addedAt && item.removedAt <= before.addedAt)))
    .sort((a, b) => b.removedAt!.localeCompare(a.removedAt!))[0];
  if (!previous?.removedAt) return null;
  const groupEnd = previous.removedReason === "관리 종료"
    ? data.managementGroups.find((group) => group.id === previous.managementGroupId)?.endDate : null;
  const removedOn = preparationDate(new Date(previous.removedAt));
  return groupEnd && groupEnd < removedOn ? groupEnd : removedOn;
}

function validateWorkWindow(data: AppData, bedId: string, workDate: string, membership?: ManagementGroupBedMembership): void {
  const code = data.beds.find((item) => item.id === bedId)?.displayCode ?? bedId;
  if (membership) {
    const joinedOn = preparationDate(new Date(membership.addedAt));
    if (workDate > joinedOn) throw new Error(`${code} 틀의 편입일(${joinedOn})까지 진행한 준비작업만 기록할 수 있습니다.`);
  }
  const releasedOn = releaseDate(data, bedId, membership);
  if (releasedOn && workDate < releasedOn) throw new Error(`${code} 틀의 직전 관리가 끝난 날(${releasedOn}) 이후의 작업을 입력해 주세요.`);
}

export function validatePreparationWorkEditDate(data: AppData, log: PreparationWorkLog, workDate: string): void {
  if (log.workDate === workDate) return;
  validatePreparationWorkDate(workDate);
  for (const target of log.targets) {
    const membership = data.memberships.find((item) => item.id === target.membershipId);
    if (!target.membershipId || membership) validateWorkWindow(data, target.bedId, workDate, membership);
  }
}

export function validatePreparationWorkDate(workDate: string): void {
  const date = new Date(`${workDate}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(workDate) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== workDate) {
    throw new Error("작업일의 연도, 월, 일을 모두 입력해 주세요.");
  }
  if (workDate > preparationDate()) throw new Error("준비작업은 오늘까지 완료한 작업만 기록할 수 있습니다.");
}

export function preparationTargets(data: AppData, target: PreparationWorkTarget, workDate: string): PreparationWorkLog["targets"] {
  validatePreparationWorkDate(workDate);

  if ("membershipIds" in target) {
    const membershipIds = [...new Set(target.membershipIds)];
    if (!membershipIds.length) throw new Error("준비작업을 연결할 틀 편입 이력을 선택해 주세요.");
    const seenBeds = new Set<string>();
    return membershipIds.map((membershipId) => {
      const membership = data.memberships.find((item) => item.id === membershipId && item.managementGroupId === target.groupId);
      const bed = data.beds.find((item) => item.id === membership?.bedId);
      if (!membership || !bed) throw new Error("기록을 연결할 틀 편입 이력을 찾을 수 없습니다.");
      if (seenBeds.has(bed.id)) throw new Error(`${bed.displayCode} 틀의 편입 이력은 한 번만 선택해 주세요.`);
      seenBeds.add(bed.id);
      validateWorkWindow(data, bed.id, workDate, membership);
      return { bedId: bed.id, membershipId: membership.id };
    });
  }

  const bedIds = [...new Set(target.bedIds)];
  if (!bedIds.length) throw new Error("준비작업을 기록할 틀을 선택해 주세요.");
  return bedIds.map((bedId) => {
    const bed = data.beds.find((item) => item.id === bedId);
    if (!bed || !canRecordPreparation(data, bed)) throw new Error(`${bed?.displayCode ?? "선택한 틀"}의 상태를 확인해 주세요. 준비중인 틀에만 기록할 수 있습니다.`);
    validateWorkWindow(data, bedId, workDate);
    return { bedId, membershipId: null };
  });
}

export function linkPreparationWork(data: AppData, memberships: ManagementGroupBedMembership[]): void {
  if (!data.preparationWorkLogs?.length) return;
  const ids = new Map(memberships.map((item) => [item.bedId, item.id]));
  data.preparationWorkLogs = data.preparationWorkLogs.map((log) => {
    if (!log.targets.some((target) => target.membershipId === null && ids.has(target.bedId))) return log;
    return {
      ...log,
      targets: log.targets.map((target) => {
        const membershipId = ids.get(target.bedId);
        return target.membershipId === null && membershipId ? { ...target, membershipId } : target;
      })
    };
  });
}
