import es from './es.json' with {type:'json'};
import pt from './pt.json' with {type:'json'};
import fr from './fr.json' with {type:'json'};
import de from './de.json' with {type:'json'};
import id from './id.json' with {type:'json'};
import th from './th.json' with {type:'json'};
import zh from './zh.json' with {type:'json'};
import ja from './ja.json' with {type:'json'};
import ko from './ko.json' with {type:'json'};
import ru from './ru.json' with {type:'json'};

// Flat key -> text dictionaries covering messages.json and static.json.
export const EXTRA_LANGUAGES=Object.freeze({es,pt,fr,de,id,th,zh,ja,ko,ru});
