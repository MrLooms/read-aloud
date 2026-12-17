// A throwaway server with a made-up teacher and class, for trying the screens. Everything is erased when it stops.
//   node dev/demo-server.mjs      then open http://127.0.0.1:8198/
// Fake logins:  teacher  teacher@demo.example / demo-teacher-pass
//               students are printed below (made fresh each start)
import { startTestServer } from './test-lib.mjs';

const port = Number(process.argv[2]) || 8198;
const srv = await startTestServer(port);
await srv.admin('/api/collections/teachers/records', { name: 'Demo Teacher', email: 'teacher@demo.example', password: 'demo-teacher-pass', passwordConfirm: 'demo-teacher-pass' });
const teacher = await srv.signIn('teachers', 'teacher@demo.example', 'demo-teacher-pass');
const must = async (name, ...args) => {
  const r = await srv.rpc(teacher, name, ...args);
  if (r.status !== 200) throw new Error(name + ' ' + JSON.stringify(r.data));
  return r.data.result;
};
const cls = await must('apiTeacherAddClass', 'Demo 6A');
const logins = await must('apiTeacherAddStudents', cls.id, 'Test Ann\nTest Bo');
console.log('Demo server ready on ' + srv.base + '   (class code ' + cls.code + ')');
logins.forEach(l => console.log(l.name + ': ' + l.username + ' / ' + l.password + '   (one-time password: you choose a new one at first sign in)'));
process.on('SIGINT', () => { srv.stop(); setTimeout(() => process.exit(0), 700); });
