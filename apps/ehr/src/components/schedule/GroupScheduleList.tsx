import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import {
  Box,
  Button,
  IconButton,
  Paper,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Tooltip,
  Typography,
} from '@mui/material';
import { useMutation } from '@tanstack/react-query';
import { enqueueSnackbar } from 'notistack';
import { ReactElement } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { toggleScheduleActive } from 'src/api/api';
import { ScheduleListItem } from 'utils/lib/types/api/schedules';
import { useApiClients } from '../../hooks/useAppClients';

interface GroupScheduleListProps {
  groupId: string;
  groupName: string;
  /** The services bookable through the group; empty = all. */
  serviceLabels: string[];
  schedules: ScheduleListItem[];
  /** After a schedule's active flag changed. */
  onChanged: () => void;
}

/**
 * The Schedules card on an own-schedule group's page: the same card a provider's Employees page has
 * (PractitionerRoleList), listing the group's own schedules with a pencil to the schedule's page.
 */
export default function GroupScheduleList({
  groupId,
  groupName,
  serviceLabels,
  schedules,
  onChanged,
}: GroupScheduleListProps): ReactElement {
  const { oystehrZambda } = useApiClients();
  const navigate = useNavigate();
  const addUrl = `/admin/schedule/add?group=${groupId}`;
  const setActive = useMutation({
    mutationFn: async ({ scheduleId, active }: { scheduleId: string; active: boolean }) => {
      if (!oystehrZambda) throw new Error('zambda client not ready');
      return toggleScheduleActive({ scheduleId, active }, oystehrZambda);
    },
    onSuccess: (_data, variables) => {
      enqueueSnackbar(variables.active ? 'Schedule activated.' : 'Schedule deactivated.', { variant: 'success' });
      onChanged();
    },
    onError: (err, variables) => {
      console.error(err);
      enqueueSnackbar(variables.active ? 'Failed to activate schedule.' : 'Failed to deactivate schedule.', {
        variant: 'error',
      });
    },
  });
  const services = serviceLabels.length ? serviceLabels.join(', ') : 'All services';

  return (
    <Paper sx={{ padding: 3, marginTop: 3 }} data-testid="group-schedule-list">
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <Typography variant="h4" color="primary.dark" sx={{ fontWeight: '600 !important' }}>
          {schedules.length === 1 ? 'Schedule' : 'Schedules'}
        </Typography>
        {schedules.length === 0 ? (
          <Button variant="contained" onClick={() => navigate(addUrl)}>
            Set up scheduling
          </Button>
        ) : (
          <Button variant="outlined" onClick={() => navigate(addUrl)}>
            Add another schedule
          </Button>
        )}
      </Box>

      {schedules.length === 0 && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
          No schedule configured yet. Click <strong>Set up scheduling</strong> to create one.
        </Typography>
      )}

      {schedules.length > 0 && (
        <Table size="small" sx={{ mt: 2 }}>
          <TableHead>
            <TableRow>
              <TableCell sx={{ fontWeight: 'bold' }}>Schedule</TableCell>
              <TableCell sx={{ fontWeight: 'bold' }}>Services</TableCell>
              <TableCell sx={{ fontWeight: 'bold', width: '12%' }}>Active</TableCell>
              <TableCell sx={{ fontWeight: 'bold', width: '12%' }} align="right">
                Actions
              </TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {schedules.map((row) => {
              const active = row.active !== false;
              return (
                <TableRow key={row.id} sx={{ opacity: active ? 1 : 0.6 }}>
                  <TableCell sx={{ color: active ? 'text.primary' : 'text.disabled' }}>
                    {row.displayName || groupName}
                  </TableCell>
                  <TableCell>{services}</TableCell>
                  <TableCell>
                    <Tooltip title={active ? 'Deactivate schedule' : 'Activate schedule'}>
                      <Switch
                        size="small"
                        checked={active}
                        onChange={(e) => setActive.mutate({ scheduleId: row.id, active: e.target.checked })}
                        disabled={setActive.isPending && setActive.variables?.scheduleId === row.id}
                        inputProps={{ 'aria-label': active ? 'Deactivate schedule' : 'Activate schedule' }}
                      />
                    </Tooltip>
                  </TableCell>
                  <TableCell align="right">
                    <Tooltip title="Edit schedule">
                      <IconButton size="small" component={Link} to={`/admin/schedule/id/${row.id}`}>
                        <EditOutlinedIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </Paper>
  );
}
