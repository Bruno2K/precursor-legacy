(function(){
 'use strict';
 function initialize(){
  document.querySelectorAll('.px-nav').forEach(function(nav){
   nav.querySelectorAll('.px-nav-dropdown > a').forEach(function(link){link.setAttribute('aria-expanded','false');link.addEventListener('click',function(event){event.preventDefault();if(document.body.classList.contains('lm-nav-collapsed'))document.querySelector('.lm-collapse')?.click();nav.classList.remove('px-nav-collapse');link.parentElement.classList.toggle('lm-menu-open');link.setAttribute('aria-expanded',String(link.parentElement.classList.contains('lm-menu-open')));});});
  });
  document.querySelectorAll('[data-lm-logout]').forEach(function(link){link.addEventListener('click',function(event){event.preventDefault();LMLogout();});});
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',initialize,{once:true});else initialize();
})();
