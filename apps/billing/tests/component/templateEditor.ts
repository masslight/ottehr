import { UserEvent } from '@testing-library/user-event';

// The template editor is an editable element, not a form control, so it has no value to read.
export function templateText(editor: HTMLElement): string {
  return Array.from(editor.querySelectorAll('p'), (line) => line.textContent).join('\n');
}

// user.clear() edits the DOM with no key press, which the editor reads as a Backspace after the last placeholder.
export async function clearTemplate(user: UserEvent, editor: HTMLElement): Promise<void> {
  await user.click(editor);
  await user.keyboard('{Control>}a{/Control}{Backspace}');
}
