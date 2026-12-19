from harness import *
import glob, os
with phone() as pg:
    open_doc(pg, "demo.ipynb"); pg.wait_for_timeout(1500)
    print("nav:", pg.evaluate("[...document.querySelectorAll('#jpm-nav .jpm-btn')].map(b=>b.dataset.target)"))
    pg.locator('#jpm-nav [data-target="chat"]').click(); pg.wait_for_timeout(1200)
    print("active:", pg.evaluate("document.querySelector('#jpm-nav .jpm-mod-active')?.dataset.target"))
    chats = pg.locator('.jp-chat-search-input')
    chats.click(); pg.wait_for_timeout(500); shot(pg, "ai2_select")
    opt = pg.locator('[role=option], .MuiAutocomplete-option')
    print("chat options:", opt.count())
    if opt.count(): opt.first.click(); pg.wait_for_timeout(1500)
    else: pg.keyboard.press("Escape")
    ta = pg.locator('.jp-chat-input-textfield textarea').first
    ta.click()
    ta.fill("Here is a long line:\n```python\nresult = some_function_with_a_long_name(argument_one=1, argument_two=2, argument_three=3)\n```\n| a | b | c | d | e | f |\n|---|---|---|---|---|---|\n| 1 | 2 | 3 | 4 | 5 | 6 |")
    ta.press("Enter"); pg.wait_for_timeout(2500)
    shot(pg, "ai3_panel")
    print(pg.evaluate("""() => ({
      send: [...document.querySelectorAll('.jp-chat-input-container .MuiIconButton-root')].filter(b=>b.offsetParent).map(b=>Math.round(b.getBoundingClientRect().width)+'x'+Math.round(b.getBoundingClientRect().height)),
      textareaFont: getComputedStyle(document.querySelector('.jp-chat-input-textfield textarea')).fontSize,
      newChat: (r => Math.round(r.width)+'x'+Math.round(r.height))(document.querySelector('.jp-chat-add jp-button').getBoundingClientRect()),
      preOverflow: [...document.querySelectorAll('.jp-chat-rendered-message pre')].map(p=>p.clientWidth+'/'+p.scrollWidth),
      msgWidth: [...document.querySelectorAll('.jp-chat-message')].map(m=>Math.round(m.getBoundingClientRect().right)),
    })"""))
    print("overflow:", overflow(pg))
    # Outline is now in More
    pg.locator('#jpm-nav [data-target="more"]').click(); pg.wait_for_timeout(400)
    print("Outline in More:", pg.locator('.jpm-sheet-item', has_text="Outline").count())
    pg.keyboard.press("Escape")
    print(errors(pg)[:3])
