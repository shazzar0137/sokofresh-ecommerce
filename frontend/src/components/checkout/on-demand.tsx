"use client";

import { Component, lazy, type ComponentType, type ReactNode } from "react";

import { ErrorState } from "@/components/common/error-state";
import { Button } from "@/components/ui/button";

/**
 * A part of checkout whose code downloads when it is needed, not with the page
 * (D-102). `preload()` starts the download early: call it only after the
 * customer did something (a tap, a focus), so it never counts in the first view.
 */
export function onDemand<P extends object>(load: () => Promise<ComponentType<P>>) {
  let started: Promise<ComponentType<P>> | null = null;
  const start = () => (started ??= load());
  return Object.assign(
    lazy(() => start().then((component) => ({ default: component }))),
    {
      preload: () => {
        start().catch(() => {}); // a failure shows where the part is used (LoadFailed)
      },
    },
  );
}

/**
 * Shown in place of a part whose code did not download (a dropped connection,
 * or a new version of the site). The rest of the checkout stays; a reload
 * fetches the code again (React keeps a failed download, so only a reload helps).
 */
export class LoadFailed extends Component<{ children: ReactNode; title?: string; message?: string }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <ErrorState
        title={this.props.title ?? "This part of the checkout didn’t load"}
        message={this.props.message ?? "Check your connection, then reload the page. Your basket is kept."}
        headingLevel={3}
        action={
          <Button variant="outline" onClick={() => window.location.reload()}>
            Reload the page
          </Button>
        }
      />
    );
  }
}
