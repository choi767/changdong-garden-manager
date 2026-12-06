import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createInitialData } from "../domain/services/seedData";
import BedDetailPage from "../pages/BedDetailPage/BedDetailPage";
import ManagementSheetPage from "../pages/ManagementSheetPage/ManagementSheetPage";
import ScheduleWorkPage from "../pages/ScheduleWorkPage/ScheduleWorkPage";
import { useGardenStore } from "../stores/gardenStore";

const repository = vi.hoisted(() => ({ save: vi.fn() }));
vi.mock("../infrastructure/repositories/gardenRepositoryFactory", () => ({ createGardenRepository: () => repository }));
vi.mock("../infrastructure/database/gardenDb", () => ({ readStoredSnapshot: vi.fn(), writeSnapshot: vi.fn(async () => {}) }));

const bed1 = "bed_1_1";
const bed2 = "bed_1_2";
const bed3 = "bed_1_3";
const bed4 = "bed_1_4";
const bed5 = "bed_1_5";
const today = "2026-12-06";
const data = () => useGardenStore.getState().data!;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${today}T01:00:00Z`));
  repository.save.mockReset().mockResolvedValue(undefined);
  useGardenStore.setState({ data: createInitialData(), notice: null });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("네 저장 버튼을 표시하고 선택한 Zone 틀만 관리표별로 한 번 저장한다", async () => {
  const store = useGardenStore.getState();
  const source = await store.createGroup([bed1], today);
  const target = await store.createGroup([bed2, bed3], today);
  await store.setBedPreparation(bed5, true);
  render(<MemoryRouter initialEntries={[`/sheets/${source.id}`]}>
    <Routes><Route path="/sheets/:sheetId" element={<ManagementSheetPage />} /></Routes>
  </MemoryRouter>);

  fireEvent.click(screen.getByRole("checkbox", { name: "멀칭" }));
  const save = screen.getByRole("button", { name: "작업/일정 저장" });
  fireEvent.click(save);
  let dialog = within(screen.getByRole("dialog", { name: "작업을 어디에 저장할까요?" }));
  expect(dialog.getAllByRole("button").map((button) => button.textContent)).toEqual(["같은존내 모든 관리표", "현재관리표", "틀번호선택", "취소"]);
  fireEvent.click(dialog.getByRole("button", { name: "취소" }));
  expect(data().workLogs).toHaveLength(0);

  fireEvent.click(save);
  fireEvent.click(screen.getByRole("button", { name: "틀번호선택" }));
  dialog = within(screen.getByRole("dialog", { name: "Zone 1 틀번호선택" }));
  expect(dialog.queryByRole("checkbox", { name: "2-1" })).not.toBeInTheDocument();
  expect(dialog.getByRole("button", { name: "선택한 틀에 저장" })).toBeDisabled();
  for (const name of ["1-2", "1-3", "1-4", "1-5"]) fireEvent.click(dialog.getByRole("checkbox", { name }));
  fireEvent.click(dialog.getByRole("button", { name: "선택한 틀에 저장" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

  expect(data().workLogs.map(({ managementSheetId, bedIds, workType }) => ({ managementSheetId, bedIds, workType }))).toEqual([
    { managementSheetId: target.id, bedIds: [bed2, bed3], workType: "멀칭" },
    { managementSheetId: null, bedIds: [bed4, bed5], workType: "멀칭" }
  ]);
  expect(data().workLogs[0].batchId).toBe(data().workLogs[1].batchId);
  expect(data().beds.find((bed) => bed.id === bed4)?.status).toBe("FALLOW");
  expect(data().beds.find((bed) => bed.id === bed5)?.status).toBe("PREPARING");
});

it("틀을 골라 예약한 일정은 작업 메뉴와 틀 상세에 보이고 완료 후에도 선택한 틀을 유지한다", async () => {
  const store = useGardenStore.getState();
  const sheet = await store.createGroup([bed1], today);
  const work = { dates: [{ date: "2026-12-07", scheduled: true }], workType: "물주기", content: "같은 날 진행", sourceSheetId: sheet.id, sourcePlantId: null };
  await expect(store.addWorkForBeds("zone_1", [bed1, "bed_2_1"], work)).rejects.toThrow("같은 Zone");
  expect(data().scheduleReminders).toHaveLength(0);
  await store.addWorkForBeds("zone_1", [bed1, bed2], work);

  const pages = render(<MemoryRouter><ScheduleWorkPage /></MemoryRouter>);
  expect(screen.getByText("틀 1-1, 1-2", { exact: true })).toBeInTheDocument();
  pages.unmount();
  const [managed, standalone] = data().scheduleReminders;
  expect(standalone.managementSheetId).toBeNull();
  expect(managed.batchId).toBe(standalone.batchId);
  await store.completeScheduleReminder(standalone.id);
  expect(data().workLogs.map(({ managementSheetId, bedIds }) => ({ managementSheetId, bedIds }))).toEqual([
    { managementSheetId: sheet.id, bedIds: [bed1] }, { managementSheetId: null, bedIds: [bed2] }
  ]);

  render(<MemoryRouter initialEntries={[`/beds/${bed2}`]}>
    <Routes><Route path="/beds/:bedId" element={<BedDetailPage />} /></Routes>
  </MemoryRouter>);
  expect(screen.getByRole("heading", { name: "틀별 작업 및 일정" })).toBeInTheDocument();
  expect(screen.getByText(/물주기.*같은 날 진행/)).toBeInTheDocument();
});
