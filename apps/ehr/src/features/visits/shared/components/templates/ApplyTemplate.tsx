import {
  Autocomplete,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  List,
  ListItem,
  ListItemText,
  TextField,
  Typography,
  useTheme,
} from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { enqueueSnackbar } from 'notistack';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { applyTemplate, createTemplate, deleteTemplate } from 'src/api/api';
import { invalidateChart } from 'src/features/visits/shared/hooks/chartSectionCache';
import { useApiClients } from 'src/hooks/useAppClients';
import { useCommandPaletteSource } from 'src/hooks/useCommandPaletteSource';
import useEvolveUser from 'src/hooks/useEvolveUser';
import { usePendingQuickPick } from 'src/hooks/usePendingQuickPick';
import { RoleType } from 'utils/lib/types/api/user.types';
import {
  TEMPLATE_SECTIONS_IN_ORDER,
  TemplatePreviewApplyOptions,
  TemplateSectionActions,
} from 'utils/lib/types/data/apply-template.types';
import { useGetAppointmentAccessibility } from '../../hooks/useGetAppointmentAccessibility';
import { GET_MEDICATION_ORDERS_QUERY_KEY } from '../../stores/appointment/appointment.queries';
import { useAppointmentData } from '../../stores/appointment/appointment.store';
import { resetExamObservationsStore } from '../../stores/appointment/reset-exam-observations';
import { resetRosObservationsStore } from '../../stores/appointment/reset-ros-observations';
import { TemplatePreviewDialog } from './TemplatePreviewDialog';
import { TemplateOption, useListTemplates } from './useListTemplates';

const ADD_NEW_SENTINEL = '__ADD_NEW__';

const TEMPLATE_SECTIONS = TEMPLATE_SECTIONS_IN_ORDER.map((section) => section.label);

const ADD_OR_UPDATE_LABEL = '+ Add or Update Template From Note';

export const ApplyTemplate: React.FC = () => {
  const [selectedTemplate, setSelectedTemplate] = useState<TemplateOption | null>(null);
  const [dialogOpen, setDialogOpen] = useState<boolean>(false);
  const [pendingTemplate, setPendingTemplate] = useState<TemplateOption | null>(null);
  const [isApplyingTemplate, setIsApplyingTemplate] = useState<boolean>(false);
  const [createDialogOpen, setCreateDialogOpen] = useState<boolean>(false);
  const [newTemplateName, setNewTemplateName] = useState<string>('');
  const [isCreatingTemplate, setIsCreatingTemplate] = useState<boolean>(false);
  const theme = useTheme();
  const { oystehrZambda } = useApiClients();
  const { encounter } = useAppointmentData();
  const queryClient = useQueryClient();
  const { isAppointmentReadOnly: isReadOnly } = useGetAppointmentAccessibility();
  const currentUser = useEvolveUser();
  const isAdmin = currentUser?.hasRole?.([RoleType.Administrator, RoleType.CustomerSupport]) ?? false;

  // Load templates using custom react-query hook
  const { templates, isLoading: isLoadingTemplates, error: templatesError } = useListTemplates();

  // Show error toast when template loading fails
  React.useEffect(() => {
    if (templatesError) {
      console.error('Error loading templates:', templatesError);
      enqueueSnackbar('Failed to load templates', { variant: 'error' });
    }
  }, [templatesError]);

  const addNewOption: TemplateOption = {
    id: ADD_NEW_SENTINEL,
    value: ADD_NEW_SENTINEL,
    label: isAdmin ? ADD_OR_UPDATE_LABEL : 'Add Template Requires Admin Role',
    isCurrentVersion: true,
  };
  const allOptions: TemplateOption[] = [addNewOption, ...templates];

  const buttonSx = {
    fontWeight: 500,
    textTransform: 'none',
    borderRadius: 6,
  };

  const handleTemplateChange = (event: React.SyntheticEvent, newValue: TemplateOption | null): void => {
    if (newValue) {
      if (newValue.value === ADD_NEW_SENTINEL) {
        if (!isAdmin) return;
        setCreateDialogOpen(true);
        return;
      }
      if (!newValue.isCurrentVersion) {
        enqueueSnackbar(
          'This template is out of date and cannot be applied. A user with admin permissions needs to update it in the Admin section.',
          { variant: 'warning' }
        );
        setSelectedTemplate(null);
        return;
      }
      setPendingTemplate(newValue);
      setDialogOpen(true);
    } else {
      setSelectedTemplate(null);
      setPendingTemplate(null);
    }
  };

  const handleDialogClose = (): void => {
    // Leave pendingTemplate in place so the dialog body doesn't change while it
    // animates out. It gets replaced on the next selection or apply.
    setDialogOpen(false);
  };

  const handleApplyTemplate = async (
    sectionActions: TemplateSectionActions,
    options?: TemplatePreviewApplyOptions
  ): Promise<void> => {
    if (!pendingTemplate) return;
    if (oystehrZambda && encounter.id) {
      setIsApplyingTemplate(true);
      try {
        const result = await applyTemplate(oystehrZambda, {
          encounterId: encounter.id,
          templateName: pendingTemplate.value,
          // Apply by id so duplicate-named templates resolve to the exact one the provider picked
          // (titles aren't unique). templateName is still sent for logging and the legacy fallback.
          templateId: pendingTemplate.id,
          sectionActions,
          ...(options?.externalLabs ? { externalLabs: options.externalLabs } : {}),
        });

        // Reset exam observations store to force reload from server
        // This is necessary because exam observations are stored in Zustand (not React Query)
        // and need to be cleared before React Query refetch triggers the update.
        // only reset when the sections have content to avoid clearing cache with no way to repopulate
        if (sectionActions.examFindings !== 'skip') resetExamObservationsStore();

        if (sectionActions.ros !== 'skip') resetRosObservationsStore();

        // TODO: use window.location.reload() if there are issues with queryClient.invalidateQueries
        await Promise.all([
          invalidateChart(queryClient, encounter.id),
          queryClient.invalidateQueries({ queryKey: [GET_MEDICATION_ORDERS_QUERY_KEY] }),
        ]);

        enqueueSnackbar('Template applied successfully!', { variant: 'success' });
        // Surface any soft warnings the apply zambda returned (e.g. an in-house
        // lab plan whose ActivityDefinition is missing in this environment).
        // One snackbar per warning so they don't get truncated.
        for (const warning of result?.warnings ?? []) {
          enqueueSnackbar(warning.message, { variant: 'warning' });
        }
      } catch (error) {
        console.log('error', JSON.stringify(error));
        const errorMessage = error instanceof Error ? error.message : 'An error occurred while applying the template';
        enqueueSnackbar(errorMessage, { variant: 'error' });
      } finally {
        setIsApplyingTemplate(false);
      }
    }
    setSelectedTemplate(pendingTemplate);
    setDialogOpen(false);
    // Keep pendingTemplate while the dialog animates out; the next selection
    // (or another apply) will overwrite it.
  };

  const selectTemplateByName = (templateName: string): void => {
    const option = templates.find((t) => t.value === templateName);
    if (!option) return;
    setPendingTemplate(option);
    setDialogOpen(true);
  };

  const selectTemplateRef = useRef(selectTemplateByName);
  selectTemplateRef.current = selectTemplateByName;

  const commandPaletteItems = useMemo(
    () =>
      isReadOnly
        ? []
        : templates.map((template) => ({
            id: `template-${template.id}`,
            label: template.label,
            category: 'Apply Template',
            onSelect: () => selectTemplateRef.current(template.value),
          })),
    [isReadOnly, templates]
  );
  useCommandPaletteSource('templates', commandPaletteItems);

  const handlePendingTemplate = useCallback((payload: TemplateOption) => {
    selectTemplateRef.current(payload.value);
  }, []);
  usePendingQuickPick('templates', handlePendingTemplate);

  const [showOverwriteConfirm, setShowOverwriteConfirm] = useState(false);
  const [overwriteTemplateName, setOverwriteTemplateName] = useState('');

  const handleCreateDialogClose = (): void => {
    setCreateDialogOpen(false);
    setNewTemplateName('');
    setShowOverwriteConfirm(false);
    setOverwriteTemplateName('');
  };

  const handleSaveTemplate = async (): Promise<void> => {
    if (!oystehrZambda || !encounter.id || !newTemplateName.trim()) return;

    const trimmedName = newTemplateName.trim();

    // Check for duplicate name — if exists, show overwrite confirmation
    const existingTemplate = templates.find((t) => t.label.toLowerCase() === trimmedName.toLowerCase());
    if (existingTemplate && !showOverwriteConfirm) {
      setOverwriteTemplateName(trimmedName);
      setShowOverwriteConfirm(true);
      return;
    }

    setIsCreatingTemplate(true);
    try {
      // If overwriting, delete the old template first
      if (existingTemplate) {
        if (!existingTemplate.id) {
          enqueueSnackbar('Cannot overwrite template: missing template ID', { variant: 'error' });
          return;
        }
        await deleteTemplate(oystehrZambda, { templateId: existingTemplate.id });
      }

      const result = await createTemplate(oystehrZambda, {
        encounterId: encounter.id,
        templateName: trimmedName,
      });
      await queryClient.invalidateQueries({ queryKey: ['list-templates'] });
      if (result.warnings.length) {
        for (const warning of result.warnings) {
          enqueueSnackbar(warning.message, { variant: 'warning' });
        }
      }
      enqueueSnackbar(
        existingTemplate
          ? `Template "${trimmedName}" updated successfully!`
          : `Template "${trimmedName}" created successfully!`,
        { variant: 'success' }
      );

      handleCreateDialogClose();
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Failed to save template';
      enqueueSnackbar(errorMessage, { variant: 'error' });
    } finally {
      setIsCreatingTemplate(false);
    }
  };

  return (
    <Box sx={{ p: 2 }}>
      <Autocomplete
        id="template-select"
        sx={{ width: '50%', minWidth: 200 }}
        value={selectedTemplate}
        options={allOptions}
        getOptionLabel={(option) => option.label}
        isOptionEqualToValue={(option, value) => option.value === value.value}
        onChange={handleTemplateChange}
        disabled={isLoadingTemplates || isReadOnly}
        filterOptions={(options, { inputValue }) => {
          const query = inputValue.toLowerCase();
          return options.filter(
            (option) =>
              option.value === ADD_NEW_SENTINEL ||
              (option.label || '').toLowerCase().includes(query) ||
              (option.value || '').toLowerCase().includes(query)
          );
        }}
        renderOption={(props, option) => {
          if (option.value === ADD_NEW_SENTINEL) {
            return (
              <li
                {...props}
                key={option.value}
                aria-disabled={!isAdmin}
                style={{ ...props.style, pointerEvents: isAdmin ? 'auto' : 'none' }}
              >
                <Typography
                  sx={{
                    fontWeight: 'bold',
                    color: isAdmin ? 'primary.main' : 'text.disabled',
                    fontStyle: isAdmin ? 'normal' : 'italic',
                  }}
                >
                  {option.label}
                </Typography>
              </li>
            );
          }
          return (
            <li {...props} key={option.value}>
              {option.label}
            </li>
          );
        }}
        renderInput={(params) => (
          <TextField
            {...params}
            label="Select condition"
            placeholder={isLoadingTemplates ? 'Loading templates...' : 'Search templates...'}
          />
        )}
        noOptionsText={isLoadingTemplates ? 'Loading templates...' : 'No templates found'}
      />

      {selectedTemplate && (
        <Box sx={{ mt: 2 }}>
          <Typography variant="body2" color="text.secondary">
            Applied template: {selectedTemplate.label}
          </Typography>
        </Box>
      )}

      <TemplatePreviewDialog
        open={dialogOpen}
        templateId={pendingTemplate?.id ?? null}
        templateName={pendingTemplate?.label ?? ''}
        isApplying={isApplyingTemplate}
        onCancel={handleDialogClose}
        onApply={handleApplyTemplate}
      />

      {/* Create/Update Template Dialog */}
      <Dialog open={createDialogOpen} onClose={handleCreateDialogClose} disableScrollLock maxWidth="sm" fullWidth>
        <DialogTitle variant="h4" color="primary.dark">
          {showOverwriteConfirm ? 'Update Existing Template?' : 'Save Note As Template'}
        </DialogTitle>
        <DialogContent>
          {showOverwriteConfirm ? (
            <DialogContentText sx={{ color: theme.palette.text.primary }}>
              A template named <strong>{overwriteTemplateName}</strong> already exists. Do you want to replace it with
              the current note&apos;s data?
            </DialogContentText>
          ) : (
            <>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                Enter a new name to create a template, or select an existing template to update it.
              </Typography>
              <Autocomplete
                freeSolo
                options={templates.map((t) => t.label)}
                value={newTemplateName}
                onInputChange={(_e, value) => setNewTemplateName(value)}
                onChange={(_e, value) => {
                  if (value) setNewTemplateName(value);
                }}
                disabled={isCreatingTemplate}
                renderInput={(params) => (
                  <TextField
                    {...params}
                    autoFocus
                    label="Template name"
                    fullWidth
                    required
                    placeholder="Type a new name or select existing..."
                  />
                )}
                sx={{ mb: 2 }}
              />
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                The following sections from the current note will be saved in the template:
              </Typography>
              <List dense disablePadding sx={{ mt: 1 }}>
                {TEMPLATE_SECTIONS.map((section) => (
                  <ListItem key={section} sx={{ py: 0, pl: 2 }}>
                    <ListItemText
                      primary={`\u2022 ${section}`}
                      primaryTypographyProps={{ variant: 'body2', color: 'text.secondary' }}
                    />
                  </ListItem>
                ))}
              </List>
            </>
          )}
        </DialogContent>
        <DialogActions sx={{ justifyContent: 'space-between', px: 3, pb: 2 }}>
          <Button
            variant="outlined"
            onClick={showOverwriteConfirm ? () => setShowOverwriteConfirm(false) : handleCreateDialogClose}
            sx={buttonSx}
            disabled={isCreatingTemplate}
          >
            {showOverwriteConfirm ? 'Back' : 'Cancel'}
          </Button>
          <Button
            variant="contained"
            onClick={handleSaveTemplate}
            sx={buttonSx}
            loading={isCreatingTemplate}
            disabled={!newTemplateName.trim()}
          >
            {showOverwriteConfirm ? 'Replace' : 'Save'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};
