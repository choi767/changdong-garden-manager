import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import LoginGate from "../components/auth/LoginGate";

const auth = vi.hoisted(() => ({ getSession: vi.fn(), onAuthStateChange: vi.fn() }));
vi.mock("../infrastructure/supabaseClient", () => ({
  isCloudModeEnabled: () => true,
  getSupabaseClient: () => client
}));
const client = { auth };
beforeEach(() => {
  vi.useFakeTimers();
  auth.getSession.mockReset();
  auth.onAuthStateChange.mockReturnValue({ data: { listener: null, subscription: { unsubscribe: vi.fn() } } });
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("startup session recovery", () => {
  it("offers retry after a stalled session and recovers without restarting", async () => {
    auth.getSession.mockImplementationOnce(() => new Promise(() => {}));
    render(<LoginGate><p>지도 화면</p></LoginGate>);
    expect(screen.getByText("로그인 상태를 확인하는 중입니다.")).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(15000); });
    expect(screen.getByText(/로그인 확인 시간이 초과/)).toBeInTheDocument();
    auth.getSession.mockResolvedValueOnce({ data: { session: { user: { id: "user" } } }, error: null });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "다시 시도" })); });
    expect(screen.getByText("지도 화면")).toBeInTheDocument();
  });
  it("reports session rejection instead of leaving an endless loading screen", async () => {
    auth.getSession.mockRejectedValueOnce(new Error("Failed to fetch"));
    await act(async () => { render(<LoginGate><p>지도 화면</p></LoginGate>); });
    expect(screen.getByText("Failed to fetch")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "다시 시도" })).toBeInTheDocument();
  });
});
