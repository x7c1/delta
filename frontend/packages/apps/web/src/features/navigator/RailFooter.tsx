import type { PointerEventHandler } from 'react';
import type { RateLimitWindow, SessionListItem } from '@delta/wire-gen';
import { cn, Meter, ProviderName } from '@delta/ui-kit';
import { rateLimitReading, rateLimitRowId } from './rateLimitReading';
import { SettingsButton } from './SettingsButton';
import { useRateLimitGroups } from './useRateLimitGroups';

/**
 * The foot of the rail: the account's usage meters and the settings button,
 * which the collapsed list would otherwise hide.
 *
 * The floating list has both in its own footer, so while it is out
 * (`listShown`) they are invisible here. They keep their space, so the tiles
 * above do not move; and the area still takes the pointer, which the rail
 * needs to tell it from the tiles (see `NavigatorColumn`).
 */
export function RailFooter({
  sessions,
  listShown,
  onPointerEnter,
  onPointerLeave,
}: {
  sessions: readonly SessionListItem[];
  listShown: boolean;
  onPointerEnter: PointerEventHandler;
  onPointerLeave: PointerEventHandler;
}) {
  const groups = useRateLimitGroups(sessions);
  return (
    <div
      data-testid="rail-footer"
      className="w-full shrink-0"
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
    >
      <div
        data-testid="rail-footer-content"
        className={cn(
          'flex flex-col items-center gap-2 py-2',
          listShown && 'invisible',
        )}
      >
        {groups.map((group) => (
          <div
            key={group.provider}
            data-testid={`rail-rate-limits-${group.provider}`}
            className={cn(
              'flex w-full flex-col items-center gap-1',
              group.restoredObservedAt !== null && 'opacity-60',
            )}
          >
            {group.showHeading && (
              <ProviderName
                provider={group.provider}
                className="text-center text-[10px] leading-tight"
              />
            )}
            <div className="flex w-8 flex-wrap justify-center gap-x-2 gap-y-1.5">
              {group.windows.map((window, index) => {
                const rowId = rateLimitRowId(window, index);
                return (
                  <RailMeter
                    key={rowId}
                    window={window}
                    restoredObservedAt={group.restoredObservedAt}
                    testId={`rail-rate-limit-${rowId}`}
                  />
                );
              })}
            </div>
          </div>
        ))}
        {/* The margin puts it right below the toggle at the head of the rail,
            which the rail's own border would shift it from by half a pixel. */}
        <SettingsButton framed className="ml-px" testId="rail-settings-entry" />
      </div>
    </div>
  );
}

/**
 * One window's meter, standing: the footer's row turned upright, so the reset
 * edge is the bottom and the fill grows up from it. A fill above the budget
 * line is ahead of the pace. The rail is too narrow for the figures, so the
 * percentage and the time to the reset are in the tooltip only.
 *
 * Two of them side by side are as wide as a session tile, and as square, so the
 * foot lines up with the tiles above.
 */
function RailMeter({
  window: rateWindow,
  restoredObservedAt,
  testId,
}: {
  window: RateLimitWindow;
  restoredObservedAt: number | null;
  testId: string;
}) {
  const { label, percentage, readout, reset, budgetLinePercentage, title } =
    rateLimitReading(rateWindow, restoredObservedAt);
  return (
    <div
      data-testid={testId}
      title={reset === null ? title : `${title}\nresets in ${reset}`}
      className="flex w-3 flex-col items-center gap-1"
    >
      <div className="relative h-12">
        <Meter
          orientation="vertical"
          value={percentage}
          label={title}
          valueText={readout}
          className="w-3"
        />
        {budgetLinePercentage !== null && (
          <span
            aria-hidden
            data-testid={`${testId}-budget-line`}
            className={cn(
              'pointer-events-none absolute inset-x-0 border-t',
              percentage > budgetLinePercentage ? 'border-surface' : 'border-fg',
            )}
            style={{
              top: Math.round(METER_HEIGHT * (1 - budgetLinePercentage / 100)),
            }}
          />
        )}
      </div>
      <span className="text-[11px] font-medium leading-none text-fg-muted">{label}</span>
    </div>
  );
}

/** The height of a meter's track in pixels: Tailwind's `h-12`. */
const METER_HEIGHT = 48;
