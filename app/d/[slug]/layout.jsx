import DirectionWorkspace from '../../../components/directions/DirectionWorkspace';

/** The workspace lives here so it stays on screen when the address changes. */
export default function DirectionLayout({ children }) {
  return (
    <>
      <DirectionWorkspace />
      {children}
    </>
  );
}
