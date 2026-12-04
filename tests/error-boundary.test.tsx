// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ErrorBoundary } from "../src/app/ErrorBoundary";

function CrashableComponent({
  shouldCrash,
}: {
  shouldCrash: () => boolean;
}) {
  if (shouldCrash()) {
    throw new Error("Simulated render crash");
  }

  return <div>Scanner restored safely</div>;
}

describe("ErrorBoundary", () => {
  afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("catches render errors without erasing localStorage and recovers on Try again", () => {
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    const savedPayload = JSON.stringify({
      version: 1,
      manifest: ["MYEC1118771222"],
      scanned: ["MYEC1118771222"],
      events: [],
      fileName: "preserved.csv",
      manifestDuplicates: 0,
      manifestInvalid: 0,
    });
    localStorage.setItem("arabian-scanner-session-v1", savedPayload);

    let crash = true;
    function Harness() {
      return (
        <ErrorBoundary>
          <CrashableComponent shouldCrash={() => crash} />
        </ErrorBoundary>
      );
    }

    render(<Harness />);

    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByText("Something went wrong")).toBeTruthy();
    expect(
      screen.getByText(
        "The scanner interface encountered an unexpected error. Your saved browser session has not been deleted.",
      ),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reload page" })).toBeTruthy();
    expect(localStorage.getItem("arabian-scanner-session-v1")).toBe(
      savedPayload,
    );
    expect(consoleErrorSpy).toHaveBeenCalled();

    crash = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(screen.getByText("Scanner restored safely")).toBeTruthy();
    expect(localStorage.getItem("arabian-scanner-session-v1")).toBe(
      savedPayload,
    );
  });
});
