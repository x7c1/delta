import { Dialog } from '@delta/ui-kit';
import { RegionFrame } from '../../reporting/RegionFrame';
import { RegionNotice } from '../../reporting/RegionNotice';
import { LaunchTrustDialog } from './LaunchTrustDialog';
import { useLaunchTrustStore } from './launchTrustStore';

/**
 * The launch-trust confirmation in its region of the screen. When it crashes,
 * its question is answered as cancelled: the send that asked is waiting for an
 * answer nobody could give any more. There is nothing left to try again then, so
 * the notice only closes.
 */
export function LaunchTrustRegion() {
  const asked = useLaunchTrustStore((state) => state.asked);
  const answer = useLaunchTrustStore((state) => state.answer);
  return (
    <RegionFrame
      name="region.launch-trust"
      // The next question, not the answer to this one, which would take the
      // notice away as soon as the crash cancelled it.
      resetKey={asked}
      loading={null}
      onCrash={() => answer(false)}
      crashed={({ retry: dismiss }) => (
        <Dialog open onClose={dismiss} title="Trust this launch?">
          <RegionNotice
            part="The launch-trust confirmation"
            note="The launch was cancelled; start it again to be asked again."
            onClose={dismiss}
          />
        </Dialog>
      )}
    >
      <LaunchTrustDialog />
    </RegionFrame>
  );
}
