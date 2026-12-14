import AddIcon from '@mui/icons-material/Add';
import DoneIcon from '@mui/icons-material/Done';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import { Box, IconButton, TextField, Typography } from '@mui/material';
import { enqueueSnackbar } from 'notistack';
import { FC, useState } from 'react';
import { CommunicationDTO } from 'utils/lib/types/api/chart-data/chart-data.types';
import { AccordionCard } from '../../../../../components/AccordionCard';
import { ActionsList } from '../../../../../components/ActionsList';
import { DeleteIconButton } from '../../../../../components/DeleteIconButton';
import { RoundedButton } from '../../../../../components/RoundedButton';
import { useChartData } from '../../hooks/useChartData';
import { useGetAppointmentAccessibility } from '../../hooks/useGetAppointmentAccessibility';
import { useSavePatientInstruction } from '../../stores/appointment/appointment.queries';
import { useDeleteChartData, useSaveChartData } from '../../stores/appointment/appointment.store';
import { PatientInstructionsTemplatesDialog } from './components/PatientInstructionsTemplatesDialog';

const nonBlankOrUndefined = (value: string): string | undefined => (value.trim() ? value : undefined);

const InstructionFields: FC<{
  title: string;
  text: string;
  onTitleChange: (value: string) => void;
  onTextChange: (value: string) => void;
  placeholder: string;
}> = ({ title, text, onTitleChange, onTextChange, placeholder }) => (
  <Box sx={{ display: 'flex', flexDirection: 'column', flexGrow: 1, gap: 2 }}>
    <TextField
      value={title}
      onChange={(e) => onTitleChange(e.target.value)}
      size="small"
      label="Instruction title"
      placeholder="Instruction title"
      fullWidth
    />
    <TextField
      value={text}
      onChange={(e) => onTextChange(e.target.value)}
      size="small"
      label="Instruction"
      placeholder={placeholder}
      multiline
      fullWidth
    />
  </Box>
);

export const PatientInstructionsCard: FC = () => {
  const [collapsed, setCollapsed] = useState(false);
  const [myQuickPicksOpen, setMyQuickPicksOpen] = useState(false);
  const [practiceQuickPicksOpen, setPracticeQuickPicksOpen] = useState(false);
  const [instruction, setInstruction] = useState('');
  const [instructionTitle, setInstructionTitle] = useState('');
  const [editingInstruction, setEditingInstruction] = useState<CommunicationDTO>();
  const { mutate: savePatientInstruction, isPending: isSavePatientInstructionLoading } = useSavePatientInstruction();
  const { mutate: saveChartData, isPending: isSaveChartDataLoading } = useSaveChartData();
  const { mutate: deleteChartData, isPending: isDeleteChartDataLoading } = useDeleteChartData();
  const isLoading = isSavePatientInstructionLoading || isSaveChartDataLoading || isDeleteChartDataLoading;
  const { isAppointmentReadOnly: isReadOnly } = useGetAppointmentAccessibility();
  const { chartData, setPartialChartData } = useChartData();
  const allInstructions = chartData?.instructions || [];
  const instructionsWithoutEduDocs = allInstructions.filter((item) => !item.educationDocRefId);

  const onAddAndSave = (): void => {
    savePatientInstruction(
      { text: nonBlankOrUndefined(instruction), title: nonBlankOrUndefined(instructionTitle) },
      {
        onError: () => {
          enqueueSnackbar('An error has occurred while saving patient instruction template. Please try again.', {
            variant: 'error',
          });
        },
      }
    );
    onAdd();
  };

  const onAdd = (): void => {
    const localInstructions = [
      ...allInstructions,
      {
        text: nonBlankOrUndefined(instruction),
        title: nonBlankOrUndefined(instructionTitle),
      },
    ];

    // Optimistic update
    setPartialChartData({
      instructions: localInstructions,
    });
    saveChartData(
      {
        instructions: [
          {
            text: nonBlankOrUndefined(instruction),
            title: nonBlankOrUndefined(instructionTitle),
          },
        ],
      },
      {
        onSuccess: (data) => {
          const instruction = (data?.chartData?.instructions || [])[0];
          if (instruction) {
            setPartialChartData({
              instructions: localInstructions.map((item) => (item.resourceId ? item : instruction)),
            });
          }
        },
        onError: () => {
          enqueueSnackbar('An error has occurred while adding patient instruction. Please try again.', {
            variant: 'error',
          });
          // Rollback to previous state
          setPartialChartData({ instructions: allInstructions });
          setInstruction(instruction);
          setInstructionTitle(instructionTitle);
        },
      }
    );

    setInstruction('');
    setInstructionTitle('');
  };

  const onSaveEdit = (): void => {
    if (!editingInstruction) return;

    const updatedInstruction = {
      ...editingInstruction,
      title: nonBlankOrUndefined(editingInstruction.title ?? ''),
      text: nonBlankOrUndefined(editingInstruction.text ?? ''),
    };

    const prevInstructions = [...allInstructions];

    setPartialChartData(
      {
        instructions: allInstructions.map((item) =>
          item.resourceId === updatedInstruction.resourceId ? updatedInstruction : item
        ),
      },
      { invalidateQueries: false }
    );

    setEditingInstruction(undefined);

    saveChartData(
      { instructions: [updatedInstruction] },
      {
        onError: () => {
          enqueueSnackbar('An error has occurred while updating patient instruction. Please try again.', {
            variant: 'error',
          });
          setPartialChartData({ instructions: prevInstructions });
          setEditingInstruction(editingInstruction);
        },
      }
    );
  };

  const onDelete = (value: CommunicationDTO): void => {
    const prevInstructions = [...allInstructions];
    // Optimistic update
    setPartialChartData(
      {
        instructions: allInstructions.filter((item) => item.resourceId !== value.resourceId),
      },
      { invalidateQueries: false }
    );
    deleteChartData(
      {
        instructions: [value],
      },
      {
        onSuccess: () => {
          // No need to update again, optimistic update already applied
        },
        onError: () => {
          enqueueSnackbar('An error has occurred while deleting patient instruction. Please try again.', {
            variant: 'error',
          });
          // Rollback to previous state
          setPartialChartData({ instructions: prevInstructions });
        },
      }
    );
  };

  return (
    <>
      <AccordionCard
        label="Patient instructions"
        collapsed={collapsed}
        onSwitch={() => setCollapsed((prevState) => !prevState)}
      >
        <Box sx={{ p: 2, display: 'flex', flexDirection: 'column', gap: 2 }}>
          {!isReadOnly && (
            <>
              <Box sx={{ display: 'flex', gap: 2, alignItems: 'flex-start' }}>
                <InstructionFields
                  title={instructionTitle}
                  text={instruction}
                  onTitleChange={setInstructionTitle}
                  onTextChange={setInstruction}
                  placeholder="Enter a new instruction or select from My Quick Picks or Practice Quick Picks"
                />
                <RoundedButton onClick={() => setMyQuickPicksOpen(true)}>My Quick Picks</RoundedButton>
                <RoundedButton onClick={() => setPracticeQuickPicksOpen(true)}>Practice Quick Picks</RoundedButton>
              </Box>
              <Box sx={{ display: 'flex', gap: 2, alignItems: 'center' }}>
                <RoundedButton
                  onClick={onAdd}
                  disabled={(!instruction.trim() && !instructionTitle.trim()) || isLoading}
                  startIcon={<AddIcon />}
                >
                  Add
                </RoundedButton>
                <RoundedButton
                  onClick={onAddAndSave}
                  disabled={(!instruction.trim() && !instructionTitle.trim()) || isLoading}
                  startIcon={<DoneIcon />}
                >
                  Add & Save to My Quick Picks
                </RoundedButton>
              </Box>
            </>
          )}

          {instructionsWithoutEduDocs.length > 0 && (
            <ActionsList
              data={instructionsWithoutEduDocs}
              getKey={(value, index) => value.resourceId || index}
              renderItem={(value) =>
                !isReadOnly && editingInstruction && editingInstruction.resourceId === value.resourceId ? (
                  <Box sx={{ display: 'flex', flexDirection: 'column', flexGrow: 1, gap: 2 }}>
                    <InstructionFields
                      title={editingInstruction.title ?? ''}
                      text={editingInstruction.text ?? ''}
                      onTitleChange={(title) => setEditingInstruction({ ...editingInstruction, title })}
                      onTextChange={(text) => setEditingInstruction({ ...editingInstruction, text })}
                      placeholder="Instruction"
                    />
                    <Box sx={{ display: 'flex', gap: 2 }}>
                      <RoundedButton onClick={() => setEditingInstruction(undefined)}>Cancel</RoundedButton>
                      <RoundedButton
                        variant="contained"
                        onClick={onSaveEdit}
                        disabled={(!editingInstruction.title?.trim() && !editingInstruction.text?.trim()) || isLoading}
                      >
                        Save
                      </RoundedButton>
                    </Box>
                  </Box>
                ) : (
                  <Box sx={{ display: 'flex', flexDirection: 'column', pt: 2 }}>
                    {value.title && (
                      <Typography fontWeight={600} sx={{ mb: '1lh' }}>
                        {value.title}
                      </Typography>
                    )}
                    {value.text && <Typography style={{ whiteSpace: 'pre-line' }}>{value.text}</Typography>}
                  </Box>
                )
              }
              renderActions={
                isReadOnly
                  ? undefined
                  : (value) =>
                      editingInstruction && editingInstruction.resourceId === value.resourceId ? null : (
                        <Box sx={{ display: 'flex' }}>
                          <IconButton
                            size="small"
                            aria-label="edit"
                            sx={{ color: 'primary.dark' }}
                            disabled={!value.resourceId || isLoading}
                            onClick={() => setEditingInstruction(value)}
                          >
                            <EditOutlinedIcon fontSize="small" />
                          </IconButton>
                          <DeleteIconButton disabled={!value.resourceId || isLoading} onClick={() => onDelete(value)} />
                        </Box>
                      )
              }
              divider
              gap={1}
            />
          )}

          {instructionsWithoutEduDocs.length === 0 && isReadOnly && (
            <Typography color="secondary.light">No patient instructions provided</Typography>
          )}
        </Box>
      </AccordionCard>

      {myQuickPicksOpen && (
        <PatientInstructionsTemplatesDialog
          open={true}
          onClose={() => setMyQuickPicksOpen(false)}
          type="provider"
          onSelect={(value) => {
            setInstruction(value.text ?? '');
            setInstructionTitle(value.title ?? '');
          }}
        />
      )}
      {practiceQuickPicksOpen && (
        <PatientInstructionsTemplatesDialog
          open={true}
          onClose={() => setPracticeQuickPicksOpen(false)}
          type="organization"
          onSelect={(value) => {
            setInstruction(value.text ?? '');
            setInstructionTitle(value.title ?? '');
          }}
        />
      )}
    </>
  );
};
