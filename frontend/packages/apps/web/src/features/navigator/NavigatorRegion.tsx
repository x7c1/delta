import { Panel } from '@delta/ui-kit';
import { RegionFrame } from '../../reporting/RegionFrame';
import { RegionNotice } from '../../reporting/RegionNotice';
import { NavigatorColumn } from './NavigatorColumn';
import type { NavigatorPaneProps } from './NavigatorPane';
import { NewSessionButton } from './NewSessionButton';
import { SettingsButton } from './SettingsButton';

/**
 * The session list in its region of the screen. Beside its notice are the
 * buttons found nowhere else on the screen: a new session, and the settings.
 */
export function NavigatorRegion(props: NavigatorPaneProps) {
  return (
    <RegionFrame
      name="region.session-list"
      // It shows the sessions, so a changed list is tried again.
      resetKey={props.sessions}
      loading={null}
      crashed={(crash) => (
        <div className="w-72 shrink-0">
          <Panel
            className="border-r border-border-default"
            headerClassName="px-2"
            header={
              <div className="flex">
                <NewSessionButton />
              </div>
            }
            footer={
              <div className="flex justify-end">
                <SettingsButton className="-mr-2.5" testId="settings-entry" />
              </div>
            }
          >
            <RegionNotice part="The session list" crash={crash} />
          </Panel>
        </div>
      )}
    >
      <NavigatorColumn {...props} />
    </RegionFrame>
  );
}
