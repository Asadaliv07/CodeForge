import { Effect } from "effect"
import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261121160841_local_model",
  up(tx) {
    return Effect.gen(function* () {
      yield* tx.run(`
        CREATE TABLE \`local_model\` (
          \`id\` text PRIMARY KEY,
          \`name\` text NOT NULL,
          \`file_path\` text NOT NULL,
          \`file_size_bytes\` integer NOT NULL,
          \`file_hash\` text,
          \`format\` text DEFAULT 'gguf' NOT NULL,
          \`architecture\` text NOT NULL,
          \`parameter_count\` text NOT NULL,
          \`quantization\` text NOT NULL,
          \`context_length\` integer NOT NULL,
          \`capabilities_json\` text NOT NULL,
          \`runtime_settings_json\` text NOT NULL,
          \`status\` text DEFAULT 'ready' NOT NULL,
          \`error_message\` text,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL,
          \`time_last_used\` integer
        );
      `)
      yield* tx.run(`CREATE UNIQUE INDEX \`local_model_file_path_unique_idx\` ON \`local_model\` (\`file_path\`);`)
      yield* tx.run(`CREATE INDEX \`local_model_architecture_idx\` ON \`local_model\` (\`architecture\`);`)
      yield* tx.run(`CREATE INDEX \`local_model_status_idx\` ON \`local_model\` (\`status\`);`)
    })
  },
}

export default migration
