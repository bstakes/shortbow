// Embedded so compiled installations do not need the starter or a checkout.
export const tasksBase = `filters:
  and:
    - 'file.ext == "md"'
    - or:
        - 'file.folder == this.file.folder + "/tasks"'
        - 'file.folder == this.file.folder + "/archive"'
    - '!file.hasProperty("kind") || note.kind == "task"'
    - '!file.hasProperty("done") || note.done == false || note.done == true'
properties:
  file.name:
    displayName: Task
  note.id:
    displayName: ID
  note.done:
    displayName: Done
views:
  - type: table
    name: Open
    filters:
      and:
        - 'file.folder == this.file.folder + "/tasks"'
        - '!file.hasProperty("done") || note.done == false'
    order:
      - file.name
      - note.id
      - note.done
  - type: table
    name: Done
    filters:
      and:
        - 'note.done == true'
    order:
      - file.name
      - note.id
      - note.done
  - type: table
    name: All tasks
    order:
      - file.name
      - note.id
      - note.done
`;
