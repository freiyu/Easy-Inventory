import { Plus } from "lucide-react";

/** Content of an "add" button. The shared texts start with "+ " (the desktop app shows them so); here an icon draws the plus. */
export function PlusLabel({ text }: { text: string }) {
  return (
    <>
      <Plus aria-hidden="true" />
      {text.replace(/^\+\s*/, "")}
    </>
  );
}
