import { Button } from '@/components/ui/button';
import { TaskBar } from '@/components/ui/task-bar';

/** The product screens' one bottom bar (`TaskBar`): the primary button FIRST, `CancelButton` last. */
export const ActionBar = TaskBar;

export function CancelButton({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  return (
    <Button variant="ghost" onClick={onClick} disabled={disabled} className="mr-auto -ml-3">
      Cancel
    </Button>
  );
}
