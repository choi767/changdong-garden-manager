import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it } from "vitest";
import Layout from "../components/layout/Layout";
import type { WorkLog } from "../domain/entities/models";
import { createInitialData } from "../domain/services/seedData";
import { WORK_TYPE_OPTIONS } from "../domain/services/workTypes";
import ScheduleWorkPage from "../pages/ScheduleWorkPage/ScheduleWorkPage";
import { useGardenStore } from "../stores/gardenStore";

function work(id: string, workDate: string, workType: string, content: string, batchId: string | null = null): WorkLog {
  return { id, workDate, workType, content, batchId, managementSheetId: null, managementSheetPlantId: null,
    bedIds: ["bed_1_1"], zoneId: "zone_1", author: "사용자", createdAt: workDate, updatedAt: workDate };
}

beforeEach(() => {
  const data = createInitialData();
  data.workLogs = [
    work("first", "2026-10-10", "로터리, 멀칭", "오전 경운", "one-batch"),
    work("second", "2026-10-10", "로터리, 멀칭", "오전 경운", "one-batch"),
    work("third", "2026-10-20", "방제(토양 벌레잡기)", "수작업 완료"),
    work("fourth", "2026-10-21", "경운(로터리 포함)", "기간 밖 기록"),
    work("fifth", "2026-10-11", "물주기", "고르지 않은 종류"),
    work("sixth", "2026-10-12", "강풍피해, 침수피해", "이전에 직접 기록한 내용")
  ];
  useGardenStore.setState({ data, loading: false, loadError: null, notice: null });
});
afterEach(cleanup);

it("같은 기간과 작업종류로 일반 작업과 3-16의 준비작업을 함께 검색한다", () => {
  const data = useGardenStore.getState().data!;
  data.workLogs.push(work("soil", "2026-11-10", "흙 보충", "일반 작업"));
  data.beds.find((bed) => bed.id === "bed_3_16")!.status = "PREPARING";
  const targets = ["bed_3_16", "bed_3_17"].map((bedId) => ({ bedId, membershipId: null }));
  data.preparationWorkLogs = [
    { id: "soil", workDate: "2026-11-14", workType: "멀칭, 흙보충", content: "준비 기록", targets, createdAt: "2026-11-14" },
    { id: "outside", workDate: "2026-12-08", workType: "흙 보충", content: "기간 밖 준비 기록", targets, createdAt: "2026-12-08" },
    { id: "other", workDate: "2026-11-14", workType: "멀칭", content: "다른 준비 기록", targets, createdAt: "2026-11-14" }
  ];
  render(<MemoryRouter><ScheduleWorkPage /></MemoryRouter>);

  screen.getByLabelText<HTMLInputElement>("시작일").value = "2026-10-01";
  screen.getByLabelText<HTMLInputElement>("종료일").value = "2026-12-07";
  fireEvent.click(screen.getByText("작업종류선택"));
  fireEvent.click(screen.getByRole("checkbox", { name: "흙 보충" }));
  fireEvent.click(screen.getByRole("button", { name: "검색" }));

  const results = within(screen.getByRole("dialog"));
  const rows = results.getAllByRole("listitem");
  expect(rows).toHaveLength(2);
  expect(rows[0]).toHaveTextContent("2026-11-14 · 멀칭, 흙보충 · 준비작업");
  expect(rows[0]).toHaveTextContent("틀 3-16, 3-17");
  expect(rows[1]).toHaveTextContent("일반 작업");
});

it("날짜와 작업 종류로 검색하고 묶음 작업을 한 건으로 보여 준 뒤 메뉴 이동 시 닫는다", () => {
  render(<MemoryRouter initialEntries={["/tasks"]}>
    <Routes><Route element={<Layout />}>
      <Route path="/" element={<h1>테스트 홈</h1>} />
      <Route path="/tasks" element={<ScheduleWorkPage />} />
    </Route></Routes>
  </MemoryRouter>);

  const headingOrder = screen.getAllByRole("heading").map((heading) => heading.textContent);
  expect(headingOrder.slice(0, 3)).toEqual(["일정/작업", "작업내용 검색", "Zone 1"]);
  const start = screen.getByLabelText<HTMLInputElement>("시작일");
  const end = screen.getByLabelText<HTMLInputElement>("종료일");
  start.value = "2026-10-22";
  end.value = "2026-10-20";
  fireEvent.click(screen.getByRole("button", { name: "검색" }));
  expect(screen.getByRole("alert")).toHaveTextContent("종료일은 시작일과 같거나 그 이후여야 합니다.");

  start.value = "2026-10-10";
  const typeSelector = screen.getByText("작업종류선택", { exact: true });
  fireEvent.click(typeSelector);
  expect(screen.getAllByRole("checkbox").map((checkbox) => checkbox.closest("label")?.textContent)).toEqual(WORK_TYPE_OPTIONS);
  expect(screen.queryByRole("checkbox", { name: "강풍피해" })).not.toBeInTheDocument();
  expect(screen.queryByRole("checkbox", { name: "침수피해" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("checkbox", { name: "경운(로터리 포함)" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "방제(토양 수작업벌레잡기)" }));
  expect(typeSelector).toHaveTextContent(/^작업종류선택$/);
  const search = screen.getByRole("button", { name: "검색" });
  fireEvent.click(search);
  const dialog = within(screen.getByRole("dialog", { name: "작업 검색 결과" }));
  expect(dialog.getAllByRole("listitem")).toHaveLength(2);
  expect(dialog.getByText("수작업 완료")).toBeInTheDocument();
  expect(dialog.getAllByText("오전 경운")).toHaveLength(1);
  expect(dialog.queryByText("기간 밖 기록")).not.toBeInTheDocument();
  expect(dialog.queryByText("고르지 않은 종류")).not.toBeInTheDocument();

  fireEvent.click(dialog.getByRole("button", { name: "끄기" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "선택 해제" }));
  fireEvent.click(search);
  expect(within(screen.getByRole("dialog")).getByText("이전에 직접 기록한 내용")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "홈" }));
  expect(screen.getByRole("heading", { name: "테스트 홈" })).toBeInTheDocument();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});
