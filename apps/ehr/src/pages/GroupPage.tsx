import { otherColors } from '@ehrTheme/colors';
import CheckBoxIcon from '@mui/icons-material/CheckBox';
import CheckBoxOutlineBlankIcon from '@mui/icons-material/CheckBoxOutlineBlank';
import ContentCopyRoundedIcon from '@mui/icons-material/ContentCopyRounded';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import { LoadingButton } from '@mui/lab';
import {
  Autocomplete,
  Box,
  Button,
  Checkbox,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  Skeleton,
  Switch,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { HealthcareService, Location, Practitioner, PractitionerRole, Schedule } from 'fhir/r4b';
import { enqueueSnackbar } from 'notistack';
import { ReactElement, useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { listScheduleOwners, listServiceCategories, toggleGroupActive, updateGroup } from 'src/api/api';
import CustomBreadcrumbs from 'src/components/CustomBreadcrumbs';
import { GroupComposition, GroupCompositionChoice } from 'src/components/schedule/GroupCompositionChoice';
import GroupScheduleList from 'src/components/schedule/GroupScheduleList';
import { formatLocationLabel } from 'src/components/schedule/locationLabel';
import { isValidSlug, ScheduleStrategy, SLUG_VALIDATION_MESSAGE } from 'utils/lib/fhir/constants';
import { getAllFhirSearchPages } from 'utils/lib/fhir/getAllFhirSearchPages';
import {
  getGroupAllLocations,
  getGroupAssignmentMode,
  getPractitionerRoleAllCategories,
} from 'utils/lib/fhir/healthcareService';
import { getSlugForBookableResource, scheduleStrategyForHealthcareService } from 'utils/lib/fhir/helpers';
import { getIdFromReference } from 'utils/lib/fhir/reference';
import { BOOKING_CONFIG } from 'utils/lib/ottehr-config/booking';
import { useApiClients } from '../hooks/useAppClients';
import PageContainer from '../layout/PageContainer';
import { useHydratedSupportedCategoryHsIds } from './useHydratedSupportedCategoryHsIds';

type AssignmentMode = 'anonymous' | 'provider';

const INTAKE_URL = import.meta.env.VITE_APP_PATIENT_APP_URL;

const compositionOf = (group: HealthcareService): GroupComposition =>
  scheduleStrategyForHealthcareService(group) === ScheduleStrategy.owns
    ? 'own'
    : getGroupAllLocations(group)
    ? 'all'
    : 'locations';

/** What changes for patients when a group switches between pooling providers and its own schedule. */
export const switchWarning = (from: GroupComposition, to: GroupComposition, scheduleCount: number): string[] => {
  if ((from === 'own') === (to === 'own')) return [];
  if (to === 'own') {
    return [
      "Patients booking through this group's link will get times on the group's own schedule instead of its providers' schedules. Visits already booked stay with their providers.",
      ...(scheduleCount === 0
        ? ['The group has no schedule yet, so its link offers no times until one is set up.']
        : []),
    ];
  }
  return [
    "Patients booking through this group's link will get times on its providers' schedules instead of the group's own schedule. Visits already booked stay on the group's schedule.",
  ];
};

function WarningNote({ lines }: { lines: string[] }): ReactElement {
  return (
    <Box
      sx={{ marginTop: 1, padding: 1, background: otherColors.dialogNote, borderRadius: '4px', maxWidth: 640 }}
      display="flex"
      data-testid="group-switch-warning"
    >
      <WarningAmberIcon sx={{ marginTop: 1, color: otherColors.warningIcon }} />
      <Typography variant="body2" color="#212130" sx={{ m: 1.25 }}>
        {lines.join(' ')}
      </Typography>
    </Box>
  );
}

export default function GroupPage(): ReactElement {
  return (
    <PageContainer>
      <GroupPageContent />
    </PageContainer>
  );
}

function GroupPageContent(): ReactElement {
  const { oystehr, oystehrZambda } = useApiClients();

  const groupID = useParams()['group-id'] as string;

  const [group, setGroup] = useState<HealthcareService | undefined>(undefined);
  const [loading, setLoading] = useState<boolean>(false);
  const [locations, setLocations] = useState<Location[] | undefined>(undefined);
  const [practitioners, setPractitioners] = useState<Practitioner[] | undefined>(undefined);
  const [practitionerRoles, setPractitionerRoles] = useState<PractitionerRole[] | undefined>(undefined);
  // Schedules owned by the PRs above (via _revinclude). Used to deep-link
  // each provider in the providers-per-location widget to their schedule
  // editor. Stored alongside PRs so the PR→Schedule mapping can be
  // derived rather than independently maintained.
  const [schedules, setSchedules] = useState<Schedule[] | undefined>(undefined);
  // The group's `.location[]` — the admin-set location lever. Composes with
  // any pre-existing PR.healthcareService[] back-references at slot-
  // resolution time (PR back-refs are no longer managed from this page;
  // edit them via per-PR config pages if needed).
  const [selectedLocationIds, setSelectedLocationIds] = useState<string[]>([]);
  // Who the group pools: every active PR in the system (ignoring any Location
  // selection), the providers at the picked Locations, or no one because the
  // group books on its own schedule. `savedComposition` is what FHIR holds, so
  // Save can warn before the booking link starts offering different times.
  const [composition, setComposition] = useState<GroupComposition>('all');
  const [savedComposition, setSavedComposition] = useState<GroupComposition>('all');
  const [confirmSwitch, setConfirmSwitch] = useState(false);
  const allLocations = composition === 'all';
  const ownSchedule = composition === 'own';
  const [assignmentMode, setAssignmentMode] = useState<AssignmentMode>('anonymous');
  // Categories the group supports. Authoritative — what the patient is allowed
  // to book through this group. Admin-curated; a Massage group containing a
  // multi-skill member shouldn't expose that member's other categories. State
  // + hydration live in the hook so the race-prone "wait for both queries"
  // logic is covered by a focused unit test.
  const [name, setName] = useState<string>('');
  const [slug, setSlug] = useState<string>('');
  const [copiedLink, setCopiedLink] = useState<string | null>(null);
  // HealthcareService.active — deactivating drops the group from booking without
  // losing its config. Toggled immediately (separate from the Save below).
  const [active, setActive] = useState<boolean>(true);
  const [statusPatchLoading, setStatusPatchLoading] = useState<boolean>(false);

  // Load the clinic-wide service-category catalog to translate role
  // healthcareService refs → category code / name / duration for display.
  const { data: categoryData } = useQuery({
    queryKey: ['service-categories-list-for-group-admin'],
    queryFn: async () => {
      if (!oystehrZambda) return { serviceCategories: [] };
      try {
        return await listServiceCategories(oystehrZambda);
      } catch {
        return { serviceCategories: [] };
      }
    },
    enabled: !!oystehrZambda,
  });
  // The group's own schedules (strategy owns), through the schedules zambda.
  const schedulesQuery = useQuery({
    queryKey: ['group-schedules', groupID],
    queryFn: async () => (oystehrZambda ? listScheduleOwners({ ownerType: 'HealthcareService' }, oystehrZambda) : null),
    enabled: !!oystehrZambda,
  });
  const groupSchedules = useMemo(
    () => schedulesQuery.data?.list.find((item) => item.owner.id === groupID)?.schedules ?? [],
    [schedulesQuery.data, groupID]
  );
  const switchLines = switchWarning(savedComposition, composition, groupSchedules.length);

  // Lookup: synthetic-id → category metadata. Keys are FHIR HealthcareService
  // ids (UUIDs) for runtime-registered categories and category codes (kebab
  // slugs) for BOOKING_CONFIG entries. The two namespaces don't collide.
  // Why merge: the group's `type[]` allow-list stores codes, and BOOKING_CONFIG
  // codes (urgent-care, workers-comp, …) are valid entries — if we keyed the
  // catalog on FHIR ids only, hydration would silently drop those codes and
  // the booking-links section would render empty for any group that allow-
  // listed a compiled-in category. Same merge pattern as
  // ServiceCategoriesAdminPage.
  //
  // Each entry carries a `source`: PR.healthcareService correlation (the
  // "offered at this location" check below) only applies to FHIR-backed
  // entries — PRs reference real HealthcareService ids, never compiled-in
  // codes. Code-keyed BOOKING_CONFIG entries are implicitly offered everywhere
  // by every provider; the correlation skips them.
  const categoryByHsId = useMemo(() => {
    const map = new Map<
      string,
      {
        code: string;
        name: string;
        durationMinutes: number;
        serviceModes: Array<'in-person' | 'virtual'>;
        visitTypes: Array<'prebook' | 'walk-in'>;
        source: 'booking-config' | 'fhir';
      }
    >();
    // BOOKING_CONFIG first: it's the source of truth on collision (admin-
    // create-service-category rejects new FHIR records with a colliding code,
    // but legacy data could still exist). Tracking the booking codes lets
    // the FHIR loop skip any same-code entry instead of double-listing it.
    const bookingCodes = new Set<string>();
    for (const sc of BOOKING_CONFIG.serviceCategories) {
      const code = sc.category.code;
      if (!code) continue;
      bookingCodes.add(code);
      map.set(code, {
        code,
        name: sc.category.display || code,
        durationMinutes: 15,
        serviceModes: sc.serviceModes as Array<'in-person' | 'virtual'>,
        visitTypes: sc.visitTypes as Array<'prebook' | 'walk-in'>,
        source: 'booking-config',
      });
    }
    for (const sc of categoryData?.serviceCategories || []) {
      const id = (sc as any).id;
      if (!id) continue;
      if (bookingCodes.has(sc.code)) continue; // BOOKING_CONFIG wins; don't duplicate.
      map.set(id, {
        code: sc.code,
        name: sc.name,
        durationMinutes: (sc as any).config?.durationMinutes ?? 15,
        serviceModes: ((sc as any).config?.serviceModes ?? ['in-person']) as Array<'in-person' | 'virtual'>,
        visitTypes: ((sc as any).config?.visitTypes ?? ['prebook']) as Array<'prebook' | 'walk-in'>,
        source: 'fhir',
      });
    }
    return map;
  }, [categoryData]);

  // Categories the group supports — see the comment near `group` state. Hook
  // hydrates from group.type[] once both `group` and the FHIR catalog query
  // have resolved; the `categoryData !== undefined` flag distinguishes
  // "query done with empty catalog" from "still loading."
  const [supportedCategoryHsIds, setSupportedCategoryHsIds] = useHydratedSupportedCategoryHsIds(
    group,
    categoryByHsId,
    categoryData !== undefined
  );

  // For each Location, count the distinct active providers that picking the
  // Location would pull into the group's pool. "Provider" = distinct
  // Practitioner reference among active PRs that reference the Location via
  // their .location[]. Multiple PRs of the same provider at the same
  // Location (e.g. intake + surgery schedules) count once — this is a
  // people-count hint for the admin, not a slot-count.
  const providerCountByLocationId = useMemo(() => {
    const counts = new Map<string, number>();
    for (const loc of locations || []) {
      if (!loc.id) continue;
      const providerRefs = new Set<string>();
      for (const role of practitionerRoles || []) {
        if (role.active === false) continue;
        const hits = role.location?.some((ref) => ref.reference === `Location/${loc.id}`);
        if (!hits) continue;
        const pracRef = role.practitioner?.reference;
        if (pracRef) providerRefs.add(pracRef);
      }
      counts.set(loc.id, providerRefs.size);
    }
    return counts;
  }, [locations, practitionerRoles]);

  // Picker options: only Locations with status=active are pickable. Matches
  // the filter used when creating PractitionerRoles (PractitionerRoleList:
  // `params: [{ name: 'status', value: 'active' }]`), so admins can't
  // attach a Location to this group that's effectively invisible elsewhere.
  // The raw `locations` fetch is intentionally not filtered — already-
  // attached legacy Locations whose status has since flipped still need
  // their name resolved for chips and the per-category subtext.
  // Sort order: Locations with at least one active provider come first,
  // then Locations with none. Within each tier, sort alphabetically
  // ascending by Location name.
  const sortedLocationIds = useMemo(() => {
    const nameById = new Map((locations || []).filter((l) => l.id).map((l) => [l.id!, l.name || ''] as const));
    return (locations || [])
      .filter((l) => !!l.id && l.status === 'active')
      .map((l) => l.id!)
      .sort((a, b) => {
        const aHas = (providerCountByLocationId.get(a) ?? 0) > 0;
        const bHas = (providerCountByLocationId.get(b) ?? 0) > 0;
        if (aHas !== bHas) return aHas ? -1 : 1;
        return (nameById.get(a) ?? '').localeCompare(nameById.get(b) ?? '');
      });
  }, [locations, providerCountByLocationId]);

  // PR id → its first Schedule's id, derived from the Schedules fetched
  // alongside the PRs. Only counts Schedules where the PR is the PRIMARY
  // actor (actor[0]) — SchedulePage and the EHR get-schedule zambda both
  // resolve owner type via `schedule.actor[0].reference`, so a multi-
  // actor Schedule like `[Location, PR]` would render as Location-owned
  // even though our `_revinclude:Schedule:actor:PractitionerRole`
  // returned it. Restricting to primary keeps the link pointed at a
  // Schedule SchedulePage will actually render as a PR's schedule.
  const scheduleIdByPrId = useMemo(() => {
    const map = new Map<string, string>();
    for (const sched of schedules ?? []) {
      if (!sched.id) continue;
      const primary = sched.actor?.[0]?.reference;
      if (!primary) continue;
      const [actorType, actorId] = primary.split('/');
      if (actorType === 'PractitionerRole' && actorId && !map.has(actorId)) {
        map.set(actorId, sched.id);
      }
    }
    return map;
  }, [schedules]);

  // Read-only breakdown for the widget below the Location picker: active
  // providers at each in-pool location, with the group-relevant services
  // each one offers. Surfaces what the location-based composition will
  // pool, without re-introducing a per-PR picker on this page. A provider
  // with multiple PRs at the same location (e.g. intake + surgery
  // schedules) shows once per location with the union of relevant services
  // across their PRs there. Providers offering none of the group's
  // services are hidden (they don't contribute).
  //
  // Output differs slightly between the two composition modes:
  //   - selected locations: keep every selected location in the output,
  //     including ones with no relevant providers, since the admin chose
  //     each and "this one's empty" is actionable signal.
  //   - all locations: filter out empty ones — admin chose "everywhere,"
  //     not each individually, so flooding the widget with "no providers
  //     here" rows for unrelated locations would drown out the signal.
  const locationProviderRollup = useMemo(() => {
    if (!allLocations && selectedLocationIds.length === 0) return [];
    const relevantHsIdSet = new Set(supportedCategoryHsIds);
    const targetLocationIds = allLocations
      ? (locations || []).map((l) => l.id).filter((id): id is string => !!id)
      : selectedLocationIds;
    const targetLocationIdSet = new Set(targetLocationIds);
    const byLocation = new Map<string, Map<string, { name: string; services: Set<string>; scheduleId?: string }>>();
    for (const role of practitionerRoles || []) {
      if (role.active === false) continue;
      if (!role.id) continue;
      const pracId = getIdFromReference(role.practitioner?.reference);
      if (!pracId) continue;
      for (const locRef of role.location || []) {
        const locId = getIdFromReference(locRef.reference);
        if (!locId || !targetLocationIdSet.has(locId)) continue;
        if (!byLocation.has(locId)) byLocation.set(locId, new Map());
        const byPrac = byLocation.get(locId)!;
        if (!byPrac.has(pracId)) {
          const prac = (practitioners || []).find((p) => p.id === pracId);
          const name = prac?.name?.[0] ? oystehr?.fhir.formatHumanName(prac.name[0]) || 'Unknown' : 'Unknown';
          // Resolve to the first PR-for-this-practitioner-at-this-location's
          // Schedule. A provider with intake + surgery PRs at the same
          // location collapses to one row in the widget; the link lands
          // on whichever PR's Schedule we encountered first.
          byPrac.set(pracId, { name, services: new Set<string>(), scheduleId: scheduleIdByPrId.get(role.id) });
        }
        const entry = byPrac.get(pracId)!;
        if (getPractitionerRoleAllCategories(role)) {
          // PR opts into every category; expand to all of the group's
          // supported categories so the rollup reflects the actual coverage.
          for (const hsId of relevantHsIdSet) {
            const catName = categoryByHsId.get(hsId)?.name;
            if (catName) entry.services.add(catName);
          }
        } else {
          for (const hsRef of role.healthcareService || []) {
            const hsId = getIdFromReference(hsRef.reference);
            if (!hsId || !relevantHsIdSet.has(hsId)) continue;
            const catName = categoryByHsId.get(hsId)?.name;
            if (catName) entry.services.add(catName);
          }
        }
      }
    }
    const rows = targetLocationIds.map((locId) => {
      const byPrac = byLocation.get(locId) ?? new Map();
      const providers = Array.from(byPrac.entries())
        .filter(([, entry]) => entry.services.size > 0)
        .map(([id, entry]) => ({
          id,
          name: entry.name,
          services: Array.from(entry.services).sort(),
          scheduleId: entry.scheduleId,
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
      return {
        locationId: locId,
        // Suffix inactive Locations so the rollup matches the chip in the
        // picker — slot generation skips them, and the admin should see why
        // a previously-listed Location now contributes nothing.
        locationName: formatLocationLabel(locations || [], locId),
        providers,
      };
    });
    const filtered = allLocations ? rows.filter((r) => r.providers.length > 0) : rows;
    return filtered.sort((a, b) => a.locationName.localeCompare(b.locationName));
  }, [
    allLocations,
    selectedLocationIds,
    locations,
    practitionerRoles,
    practitioners,
    supportedCategoryHsIds,
    categoryByHsId,
    oystehr,
    scheduleIdByPrId,
  ]);

  // Build one booking link per (category × mode × flow) the category supports.
  // No location or provider targeting — the patient lands on the group's slot-
  // list page and picks from there. Categories come from the group's admin-
  // curated allow-list (supportedCategoryHsIds), independent of which members
  // happen to be in the group; the slot resolver decides who's bookable.
  const bookingLinks = useMemo(() => {
    if (!slug) return [];
    const groupParams = `bookingOn=${slug}&scheduleType=group`;

    const cats = supportedCategoryHsIds
      .map((hsId) => categoryByHsId.get(hsId))
      .filter((c): c is NonNullable<typeof c> => !!c);

    const links: Array<{ label: string; url: string }> = [];
    for (const cat of cats) {
      for (const mode of cat.serviceModes) {
        // Per FR-5, walk-in is location-scoped — not a group entry point.
        // Walk-in URLs for member services live on each member Location's
        // schedule admin page, not here. Group admin only ever generates
        // prebook URLs.
        const prebookSupported = (cat.visitTypes ?? []).includes('prebook');
        if (!prebookSupported) continue;
        const modeLabel = mode === 'virtual' ? ' [virtual]' : '';
        links.push({
          label: `${cat.name}${modeLabel} [prebook] — ${cat.durationMinutes} min`,
          url: `${INTAKE_URL}/prebook/${mode}?${groupParams}&serviceCategory=${encodeURIComponent(cat.code)}`,
        });
      }
    }
    return links;
  }, [slug, supportedCategoryHsIds, categoryByHsId]);

  const getOptions = useCallback(async () => {
    if (!oystehr) {
      console.log('oystehr client is not defined');
      return;
    }
    // Phase 1: load the group so the rest of the fetch graph knows which
    // Locations are already attached. Standalone GET — short and gates
    // phase 2.
    const groupTemp = await oystehr.fhir.get<HealthcareService>({
      resourceType: 'HealthcareService',
      id: groupID,
    });
    const attachedLocationIds = (groupTemp.location ?? [])
      .map((ref) => getIdFromReference(ref.reference))
      .filter((id): id is string => !!id);

    // Phase 2 (parallel): paginated PRs (with their Practitioners _included),
    // paginated active Locations, and a supplemental fetch for any already-
    // attached Locations. PRs are paginated for the same reason Locations
    // are — at scale, `_count=1000` silently truncates and the widget loses
    // anyone beyond the first page. Active Locations alone can exceed 1000,
    // so paginate with `status=active` pushed to the server to keep each
    // page small. The supplemental Locations fetch covers groups that have
    // a Location attached whose status has since flipped to inactive —
    // without it, those Locations would vanish from chips/widget/subtext
    // as soon as we filter the main fetch by status.
    const [practitionerResources, activeLocations, attachedLocations] = await Promise.all([
      getAllFhirSearchPages<PractitionerRole | Practitioner | Schedule>(
        {
          resourceType: 'PractitionerRole',
          params: [
            { name: '_include', value: 'PractitionerRole:practitioner' },
            // Pull each PR's owning Schedule along so the providers-per-
            // location widget can deep-link to the schedule editor without
            // an extra round trip per click.
            { name: '_revinclude', value: 'Schedule:actor:PractitionerRole' },
          ],
        },
        oystehr
      ),
      getAllFhirSearchPages<Location>(
        {
          resourceType: 'Location',
          params: [{ name: 'status', value: 'active' }],
        },
        oystehr
      ),
      attachedLocationIds.length > 0
        ? oystehr.fhir
            .search<Location>({
              resourceType: 'Location',
              params: [{ name: '_id', value: attachedLocationIds.join(',') }],
            })
            .then((b) => b.unbundle())
        : Promise.resolve<Location[]>([]),
    ]);

    const practitionersTemp = practitionerResources.filter((r): r is Practitioner => r.resourceType === 'Practitioner');
    const practitionerRolesTemp = practitionerResources.filter(
      (r): r is PractitionerRole => r.resourceType === 'PractitionerRole'
    );
    const schedulesTemp = practitionerResources.filter((r): r is Schedule => r.resourceType === 'Schedule');

    const locationsTemp: Location[] = [...activeLocations];
    const seenLocationIds = new Set(activeLocations.map((l) => l.id).filter((id): id is string => !!id));
    for (const loc of attachedLocations) {
      if (loc.id && !seenLocationIds.has(loc.id)) {
        locationsTemp.push(loc);
        seenLocationIds.add(loc.id);
      }
    }

    setGroup(groupTemp);
    setName(groupTemp.name ?? '');
    setSlug(getSlugForBookableResource(groupTemp) ?? '');
    setLocations(locationsTemp);
    setPractitioners(practitionersTemp);
    setPractitionerRoles(practitionerRolesTemp);
    setSchedules(schedulesTemp);
    setSelectedLocationIds(attachedLocationIds);

    setAssignmentMode(getGroupAssignmentMode(groupTemp) ?? 'anonymous');
    setComposition(compositionOf(groupTemp));
    setSavedComposition(compositionOf(groupTemp));
    setActive(groupTemp.active !== false);
  }, [oystehr, groupID]);

  useEffect(() => {
    void getOptions();
  }, [getOptions]);

  // Switching between pooling and the group's own schedule changes what the booking link offers: confirm first.
  function onSubmit(event: { preventDefault: () => void }): void {
    event.preventDefault();
    if (switchLines.length) setConfirmSwitch(true);
    else void save();
  }

  async function save(): Promise<void> {
    try {
      setConfirmSwitch(false);
      if (!oystehr) return;
      // Optimistic client-side slug validation to short-circuit round-trips —
      // the zambda runs the same check server-side (source of truth), so a
      // bypass here would just get a 400 back with the same message.
      if (slug && !isValidSlug(slug)) {
        enqueueSnackbar(`Permalink ${SLUG_VALIDATION_MESSAGE}.`, { variant: 'error' });
        return;
      }
      setLoading(true);

      // Server-side patch via admin-update-group — the zambda owns the
      // patch-operation composition (name, slug, location[], type[],
      // characteristic[]) plus slug-uniqueness enforcement and
      // service-category HS validation. Client only forwards user-visible
      // form state:
      //   - name           straight through
      //   - slug           straight through (empty string clears the identifier)
      //   - locationIds    from the picker; when allLocations=true the
      //                    zambda will discard it and write an empty
      //                    .location[] — we still forward the current
      //                    selection so a later allLocations toggle-off
      //                    saves without needing to re-pick.
      //   - supportedCategoryHsIds  the admin's curated allow-list; the
      //                             zambda expands each id to a coding
      //                             (code + display) after re-verifying
      //                             it's actually a service-category HS.
      //   - assignmentMode + allLocations + strategy  written to .characteristic[]
      //                                     with foreign codings preserved.
      try {
        await updateGroup(oystehr, {
          groupId: groupID,
          name,
          slug,
          locationIds: selectedLocationIds,
          supportedCategoryHsIds,
          assignmentMode,
          allLocations,
          strategy: ownSchedule ? 'owns' : 'pools-providers',
        });
      } catch (error) {
        // Server-side validation errors (bad slug, unknown category HS,
        // slug collision) carry admin-friendly messages we should surface
        // rather than a generic "Failed to save group."
        const message =
          error && typeof error === 'object' && 'message' in error && typeof (error as any).message === 'string'
            ? (error as any).message
            : 'Failed to save group.';
        enqueueSnackbar(message, { variant: 'error' });
        console.error('Error saving group:', error);
        return;
      }

      enqueueSnackbar('Group saved successfully!', { variant: 'success' });
      await getOptions();
    } catch (error) {
      enqueueSnackbar('Failed to save group.', { variant: 'error' });
      console.error('Error saving group:', error);
    } finally {
      setLoading(false);
    }
  }

  // A non-empty permalink must match the URL-safe shape the patient side
  // enforces, otherwise the save succeeds here but booking by slug later fails
  // with a validation error.
  const slugError = !!slug && !isValidSlug(slug);

  // Active is toggled immediately through its own zambda (not the Save button,
  // and not a direct FHIR write) — same split as Locations / PractitionerRoles.
  const setGroupActive = async (next: boolean): Promise<void> => {
    if (!oystehrZambda) return;
    const prev = active;
    setActive(next);
    setStatusPatchLoading(true);
    try {
      await toggleGroupActive({ groupId: groupID, active: next }, oystehrZambda);
      enqueueSnackbar(next ? 'Group activated.' : 'Group deactivated.', { variant: 'success' });
    } catch {
      setActive(prev);
      enqueueSnackbar('Oops. Something went wrong. Status update was not saved.', { variant: 'error' });
    } finally {
      setStatusPatchLoading(false);
    }
  };

  if (!group) {
    return (
      <div style={{ width: '100%', height: '250px' }}>
        <CircularProgress />
      </div>
    );
  }

  return (
    <>
      <CustomBreadcrumbs
        chain={[
          { link: '/admin', state: { defaultTab: 'group' }, children: 'Admin' },
          { link: '/admin/provider-groups', children: 'Provider groups' },
          { link: '#', children: group.name || <Skeleton width={150} /> },
        ]}
      />

      <Typography variant="h3" color="primary.dark" marginTop={1} marginBottom={1}>
        {group?.name || <Skeleton width={200} />}
      </Typography>
      <Typography variant="body1" sx={{ maxWidth: 820 }}>
        {ownSchedule
          ? "This group books on its own schedule. Patients booking through its link get a time on the group's schedule, limited to the locations and services configured below."
          : 'This provider group pools availability across multiple providers into a single bookable option. Patients booking through its link are matched to any available provider in the pool — limited to the locations and services configured below.'}
      </Typography>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 2 }}>
        <Switch checked={active} onClick={() => void setGroupActive(!active)} disabled={statusPatchLoading} />
        {statusPatchLoading ? (
          <CircularProgress size={20} color="inherit" />
        ) : (
          <Typography>{active ? 'Active' : 'Inactive'}</Typography>
        )}
      </Box>
      <Paper sx={{ marginTop: 2, padding: 3 }}>
        <form onSubmit={onSubmit}>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 0 }}>
            <Box>
              <Typography variant="h4" color="primary.dark" marginBottom={2}>
                Details
              </Typography>
              <TextField
                label="Name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                sx={{ width: '400px', mb: 2, display: 'block' }}
              />
              <TextField
                label="Permalink"
                size="small"
                value={slug}
                onChange={(event) => {
                  setSlug(event.target.value);
                }}
                error={slugError}
                helperText={slugError ? SLUG_VALIDATION_MESSAGE : undefined}
                sx={{ width: '250px' }}
              />
              <Typography
                variant="caption"
                sx={{ display: 'block', mt: 0.5, color: 'text.secondary', fontFamily: 'monospace' }}
              >
                e.g. /prebook/in-person?bookingOn=
                <Box component="span" sx={{ fontWeight: 700, color: 'text.primary' }}>
                  {slug || 'your-permalink'}
                </Box>
                &scheduleType=group
              </Typography>
            </Box>
            <Box>
              <Typography variant="h4" color="primary.dark" marginBottom={2}>
                Booking
              </Typography>
              <FormControl size="small" sx={{ width: 320 }}>
                <InputLabel>Assignment Mode</InputLabel>
                <Select
                  label="Assignment Mode"
                  value={assignmentMode}
                  onChange={(e) => setAssignmentMode(e.target.value as AssignmentMode)}
                >
                  <MenuItem value="anonymous">Anonymous (pooled — unassigned until claim)</MenuItem>
                  <MenuItem value="provider">Provider (assigned at book time)</MenuItem>
                </Select>
              </FormControl>
              <Typography variant="caption" sx={{ display: 'block', mt: 0.5, color: 'text.secondary' }}>
                <strong>Anonymous</strong>: booking round-robin-picks a member and writes them to the Appointment only.
                The EHR shows the visit unassigned until front-desk confirms.
                <br />
                <strong>Provider</strong>: booking writes the picked provider directly to the Encounter. The EHR shows
                them as the attending immediately.
              </Typography>
              <Box
                sx={{ display: bookingLinks.length > 0 ? 'flex' : 'none', flexDirection: 'column', gap: 0.5, mt: 3 }}
              >
                {bookingLinks.map((link) => (
                  <Box key={link.url} sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                    <Tooltip
                      title={copiedLink === link.url ? 'Link copied!' : 'Copy link'}
                      placement="top"
                      arrow
                      onClose={() => {
                        setTimeout(() => {
                          if (copiedLink === link.url) setCopiedLink(null);
                        }, 200);
                      }}
                    >
                      <Button
                        onClick={() => {
                          void navigator.clipboard.writeText(link.url);
                          setCopiedLink(link.url);
                        }}
                        sx={{ p: 0, minWidth: 0 }}
                      >
                        <ContentCopyRoundedIcon fontSize="small" />
                      </Button>
                    </Tooltip>
                    <Box sx={{ display: 'flex', flexDirection: 'column' }}>
                      <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                        {link.label}
                      </Typography>
                      <Link to={link.url} target="_blank">
                        <Typography variant="body2">{link.url}</Typography>
                      </Link>
                    </Box>
                  </Box>
                ))}
              </Box>
            </Box>
            <Box>
              <Typography variant="h4" color="primary.dark" marginBottom={2}>
                Services
              </Typography>
              <Typography variant="body1" sx={{ display: 'block', mb: 1, color: 'text.primary' }}>
                The patient is allowed to book only the checked services through this group's link. Each row shows which
                selected locations currently offer the service.
              </Typography>
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5, maxWidth: 640 }}>
                {Array.from(categoryByHsId.entries())
                  .filter(([, info]) => info.source !== 'booking-config') // Only show FHIR-backed categories for now
                  .sort(([, a], [, b]) => a.name.localeCompare(b.name))
                  .map(([hsId, info]) => {
                    const isInAllowList = supportedCategoryHsIds.includes(hsId);
                    // Selected locations where at least one active PR offers this
                    // category. When `allLocations` is on, walk every Location.
                    const targetLocationIdSet = allLocations
                      ? new Set((locations || []).map((l) => l.id).filter((id): id is string => !!id))
                      : new Set(selectedLocationIds);
                    // BOOKING_CONFIG categories have no provider-level opt-in
                    // (no FHIR HS for PR.healthcareService to reference), so
                    // we skip the FHIR correlation and list all selected
                    // locations instead.
                    const offeringLocationNames = new Set<string>();
                    if (info.source === 'booking-config') {
                      for (const locId of targetLocationIdSet) {
                        const loc = (locations || []).find((l) => l.id === locId);
                        if (loc?.name) offeringLocationNames.add(loc.name);
                      }
                    } else {
                      for (const role of practitionerRoles || []) {
                        if (role.active === false) continue;
                        // A PR with the all-categories toggle is treated as
                        // offering every catalog entry, so it offers THIS
                        // category at every Location it lists.
                        const offers =
                          getPractitionerRoleAllCategories(role) ||
                          role.healthcareService?.some((ref) => ref.reference === `HealthcareService/${hsId}`);
                        if (!offers) continue;
                        for (const locRef of role.location || []) {
                          const locId = getIdFromReference(locRef.reference);
                          if (!locId || !targetLocationIdSet.has(locId)) continue;
                          const loc = (locations || []).find((l) => l.id === locId);
                          if (loc?.name) offeringLocationNames.add(loc.name);
                        }
                      }
                    }
                    const locationsText =
                      targetLocationIdSet.size === 0
                        ? 'no locations selected'
                        : offeringLocationNames.size > 0
                        ? Array.from(offeringLocationNames).sort().join(', ')
                        : 'no selected location offers this service';
                    const isWarning = isInAllowList && targetLocationIdSet.size > 0 && offeringLocationNames.size === 0;
                    return (
                      <Box
                        key={hsId}
                        sx={{
                          display: 'flex',
                          alignItems: 'flex-start',
                          gap: 1,
                          py: 0.5,
                        }}
                      >
                        <Checkbox
                          checked={isInAllowList}
                          sx={{ p: 0.5, mt: 0.25 }}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSupportedCategoryHsIds([...supportedCategoryHsIds, hsId]);
                            } else {
                              setSupportedCategoryHsIds(supportedCategoryHsIds.filter((x) => x !== hsId));
                            }
                          }}
                        />
                        <Box>
                          <Typography variant="body2" sx={{ fontWeight: 500 }}>
                            {info.name}
                            <Typography component="span" variant="caption" sx={{ ml: 0.5, color: 'text.secondary' }}>
                              ({info.durationMinutes} min)
                            </Typography>
                          </Typography>
                          <Typography variant="caption" sx={{ color: isWarning ? 'warning.main' : 'text.secondary' }}>
                            {locationsText}
                          </Typography>
                        </Box>
                      </Box>
                    );
                  })}
                {categoryByHsId.size === 0 && (
                  <Typography variant="caption" color="text.secondary" sx={{ fontStyle: 'italic' }}>
                    No services defined yet. Create them in Admin → Services.
                  </Typography>
                )}
              </Box>
              <Typography variant="h4" color="primary.dark" marginBottom={2} marginTop={2}>
                Members
              </Typography>
              <Box sx={{ mb: 1 }}>
                <GroupCompositionChoice value={composition} onChange={setComposition} size="small" />
              </Box>
              {switchLines.length > 0 && <WarningNote lines={switchLines} />}
              {composition === 'locations' && (
                <Typography variant="body1" sx={{ color: 'text.primary', mt: 2, mb: 2 }}>
                  Selecting a Location pools every qualified provider's schedule at that Location.
                </Typography>
              )}
              <Autocomplete
                multiple
                disableCloseOnSelect
                size="small"
                sx={{ width: 640, mb: 2, display: composition === 'locations' ? undefined : 'none' }}
                options={sortedLocationIds}
                value={selectedLocationIds}
                onChange={(_e, v) => setSelectedLocationIds(v)}
                isOptionEqualToValue={(option, v) => option === v}
                // Saved selection may include Locations whose status has since
                // flipped to inactive — slot generation now skips them
                // automatically, but the helper marks them in the chip so the
                // admin can spot and remove the stale ref if desired.
                getOptionLabel={(id) => formatLocationLabel(locations || [], id)}
                renderOption={(props, id) => {
                  const loc = (locations || []).find((l) => l.id === id);
                  const selected = selectedLocationIds.includes(id);
                  const providerCount = providerCountByLocationId.get(id) ?? 0;
                  const subtext =
                    providerCount === 0
                      ? 'no active providers'
                      : `${providerCount} active provider${providerCount === 1 ? '' : 's'}`;
                  return (
                    <li {...props} key={id}>
                      <Checkbox
                        icon={<CheckBoxOutlineBlankIcon fontSize="small" />}
                        checkedIcon={<CheckBoxIcon fontSize="small" />}
                        style={{ marginRight: 8 }}
                        checked={selected}
                      />
                      <Box sx={{ display: 'flex', flexDirection: 'column' }}>
                        <Typography variant="body2">{loc?.name || id}</Typography>
                        <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                          {subtext}
                        </Typography>
                      </Box>
                    </li>
                  );
                }}
                renderInput={(params) => (
                  <TextField
                    {...params}
                    label="Group Locations"
                    placeholder={selectedLocationIds.length === 0 ? 'Add a location…' : ''}
                  />
                )}
              />
              {!ownSchedule && locationProviderRollup.length > 0 && (
                <Box
                  sx={{
                    mt: 1,
                    maxWidth: 640,
                    p: 2,
                    border: '1px solid',
                    borderColor: 'divider',
                    borderRadius: 1,
                  }}
                >
                  <Typography variant="body2" sx={{ fontWeight: 500, mb: 1 }}>
                    Providers
                  </Typography>
                  <Box sx={{ maxHeight: 280, overflow: 'auto', pr: 1 }}>
                    {locationProviderRollup.map((row) => (
                      <Box key={row.locationId} sx={{ mb: 1.5, '&:last-child': { mb: 0 } }}>
                        <Typography variant="body2" sx={{ fontWeight: 500 }}>
                          {row.locationName}
                        </Typography>
                        {row.providers.length === 0 ? (
                          <Typography
                            variant="caption"
                            sx={{ color: 'text.secondary', fontStyle: 'italic', ml: 1, display: 'block' }}
                          >
                            No providers at this location offer this group's services.
                          </Typography>
                        ) : (
                          row.providers.map((p) => (
                            <Typography
                              key={p.id}
                              variant="caption"
                              sx={{ color: 'text.secondary', display: 'block', ml: 1 }}
                            >
                              {p.scheduleId ? <Link to={`/admin/schedule/id/${p.scheduleId}`}>{p.name}</Link> : p.name}
                              {' — '}
                              {p.services.join(', ')}
                            </Typography>
                          ))
                        )}
                      </Box>
                    ))}
                  </Box>
                </Box>
              )}
            </Box>
            <Box>
              <LoadingButton
                loading={loading}
                type="submit"
                variant="contained"
                color="primary"
                size="medium"
                disabled={slugError}
              >
                Save
              </LoadingButton>
            </Box>
          </Box>
        </form>
      </Paper>
      {savedComposition === 'own' && (
        <GroupScheduleList
          groupId={groupID}
          groupName={group.name ?? ''}
          serviceLabels={supportedCategoryHsIds.flatMap((id) => {
            const name = categoryByHsId.get(id)?.name;
            return name ? [name] : [];
          })}
          schedules={groupSchedules}
          onChanged={() => void schedulesQuery.refetch()}
        />
      )}
      <Dialog open={confirmSwitch} onClose={() => setConfirmSwitch(false)} disableScrollLock>
        <DialogTitle variant="h4" color="primary.dark" sx={{ fontWeight: 600 }}>
          Change how this group books?
        </DialogTitle>
        <DialogContent>
          <WarningNote lines={switchLines} />
        </DialogContent>
        <DialogActions sx={{ justifyContent: 'flex-start' }}>
          <LoadingButton
            loading={loading}
            variant="contained"
            sx={{ fontWeight: 500, textTransform: 'none', borderRadius: 6 }}
            onClick={() => void save()}
          >
            Confirm change
          </LoadingButton>
          <Button
            variant="text"
            sx={{ fontWeight: 500, textTransform: 'none', borderRadius: 6 }}
            onClick={() => setConfirmSwitch(false)}
          >
            Cancel
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
