import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { QuestionView } from '@/components/learning/QuestionView';
import { MasteryTrace } from '@/components/learning/MasteryTrace';
import type { Question } from '@/types';

const mcq: Question = {
  id: 'q1',
  courseId: 'c',
  topicId: 't',
  skillId: 's',
  type: 'mcq',
  text: 'Which equals 1/2?',
  options: [
    { id: 'a', text: '2/3' },
    { id: 'b', text: '3/6' },
  ],
  difficulty: 1,
  version: 1,
  status: 'published',
  pool: 'practice',
  isDemo: false,
  updatedAt: '',
};

function Harness({ q }: { q: Question }) {
  const [v, setV] = useState('');
  return (
    <>
      <QuestionView question={q} value={v} onChange={setV} />
      <output role="status">{v}</output>
    </>
  );
}

describe('QuestionView', () => {
  it('selects a multiple-choice option', async () => {
    render(<Harness q={mcq} />);
    await userEvent.click(screen.getByText('3/6'));
    expect(screen.getByRole('status')).toHaveTextContent('b');
    expect(screen.getByRole('radio', { name: /3\/6/ })).toBeChecked();
  });
  it('accepts only numeric characters for numeric answers', async () => {
    render(<Harness q={{ ...mcq, type: 'numeric', options: undefined }} />);
    await userEvent.type(screen.getByLabelText('Your answer'), '1a2.5');
    expect(screen.getByLabelText('Your answer')).toHaveValue('12.5');
  });
  it('marks the right and wrong option after answering', () => {
    render(
      <QuestionView
        question={mcq}
        value="a"
        onChange={() => {}}
        reveal={{ correct: false, correctAnswer: '3/6' }}
        disabled
      />,
    );
    expect(screen.getByText('3/6').closest('label')).toHaveClass('border-high');
    expect(screen.getByText('2/3').closest('label')).toHaveClass('border-low');
  });
});

describe('MasteryTrace', () => {
  it('labels every skill with its estimate and band', () => {
    render(
      <MasteryTrace
        estimates={[
          { skillId: '1', skillName: 'Fractions', probability: 0.3 },
          { skillId: '2', skillName: 'Equations', probability: 0.9 },
        ]}
      />,
    );
    expect(screen.getByLabelText('Fractions: 30% estimated, Building')).toBeInTheDocument();
    expect(screen.getByLabelText('Equations: 90% estimated, Secure')).toBeInTheDocument();
  });
});
