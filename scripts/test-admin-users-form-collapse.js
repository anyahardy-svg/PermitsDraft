const assert = require('assert');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(path.join(__dirname, '../App.js'), 'utf8');

const modalStart = source.indexOf('{/* ADD ADMIN MODAL */}');
assert.ok(modalStart > 0, 'ADD ADMIN MODAL should exist');
const modalEnd = source.indexOf('{/* EDIT ADMIN MODAL */}', modalStart);
const adminUsersModal = source.slice(modalStart, modalEnd > modalStart ? modalEnd : modalStart + 12000);

assert.match(source, /const \[adminFormExpanded, setAdminFormExpanded\] = useState\(false\)/);
assert.match(adminUsersModal, /\+ Add admin/);
assert.match(adminUsersModal, /styles\.adminDatabaseAddHeader/);
assert.match(adminUsersModal, /adminFormExpanded && \(/);
assert.match(source, /onShowAddAdminModal[\s\S]*?setAdminFormExpanded\(false\)/);
assert.match(source, /resetAddAdminModalState[\s\S]*?setAdminFormExpanded\(false\)/);
assert.match(adminUsersModal, /Admin users/);

console.log('admin users form collapse tests passed');