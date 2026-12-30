import { screen } from "@testing-library/react";
import type userEvent from "@testing-library/user-event";

/**
 * A button of the stand-in map. The map opens only on "Set the pin on the map"
 * (D-102, F0), so that is tapped first when the map is still closed.
 */
export async function mapButton(user: ReturnType<typeof userEvent.setup>, name: string): Promise<HTMLElement> {
  const open = screen.queryByRole("button", { name: "Set the pin on the map" });
  if (open) await user.click(open);
  return screen.findByRole("button", { name });
}
