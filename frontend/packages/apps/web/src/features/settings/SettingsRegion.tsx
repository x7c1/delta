import { Dialog } from '@delta/ui-kit';
import { RegionFrame } from '../../reporting/RegionFrame';
import { RegionNotice } from '../../reporting/RegionNotice';
import { useNavStore } from '../../store/navStore';
import { SettingsView } from './SettingsView';

/** The settings dialog in its region of the screen. */
export function SettingsRegion() {
  const settingsOpen = useNavStore((state) => state.settingsOpen);
  const closeSettings = useNavStore((state) => state.closeSettings);
  return (
    <RegionFrame
      name="region.settings"
      resetKey={settingsOpen}
      loading={null}
      crashed={(crash) => (
        <Dialog open={settingsOpen} onClose={closeSettings} title="Settings">
          <RegionNotice part="The settings" crash={crash} onClose={closeSettings} />
        </Dialog>
      )}
    >
      <SettingsView />
    </RegionFrame>
  );
}
